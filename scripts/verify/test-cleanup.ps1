#Requires -Version 5.1
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$tmp = Join-Path $repo 'tmp'
if (!(Test-Path -LiteralPath $tmp)) { New-Item -ItemType Directory -Path $tmp | Out-Null }
if ((Get-Item -LiteralPath $tmp).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected test root.' }
$fixture = Join-Path $tmp "qa-cleanup-$([guid]::NewGuid().ToString('N'))"
New-Item -ItemType Directory -Path $fixture | Out-Null
$junction = Join-Path $fixture 'tmp/qa-linked/points-outside'
$script = Join-Path $fixture 'scripts/cleanup.ps1'
$batch = Join-Path $fixture 'cleanup.bat'
$powershell = Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
$gitDirectory = Split-Path -Parent (Get-Command git.exe -CommandType Application | Select-Object -First 1).Source

function Assert($value, [string]$message) {
    if (!$value) { throw $message }
}

function Write-Fixture([string]$Path, [string]$Text) {
    $file = Join-Path $fixture $Path
    [IO.Directory]::CreateDirectory((Split-Path -Parent $file)) | Out-Null
    Set-Content -LiteralPath $file -Value $Text -Encoding utf8
}

function Run-Cleanup([int]$Code, [scriptblock]$Arguments) {
    $path = $script.Replace("'", "''")
    $command = "& { $Arguments } '$path'; exit `$LASTEXITCODE"
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($command))
    $json = & $powershell -NoProfile -ExecutionPolicy Bypass -EncodedCommand $encoded
    Assert ($LASTEXITCODE -eq $Code) "Unexpected cleanup exit code: $LASTEXITCODE. Output: $json"
    return ($json | ConvertFrom-Json)
}

function Run-Batch([int]$Code, [string[]]$Options = @()) {
    $originalPath = $env:Path
    Push-Location (Join-Path $fixture 'tmp')
    try {
        $env:Path = "$gitDirectory;$env:SystemRoot\System32"
        Assert (!(Get-Command pwsh.exe -ErrorAction SilentlyContinue)) 'Fixture unexpectedly resolves PowerShell 7.'
        Assert (!(Get-Command powershell.exe -ErrorAction SilentlyContinue)) 'Fixture should require the built-in PowerShell absolute path.'
        $json = & $batch @Options
        Assert ($LASTEXITCODE -eq $Code) "Unexpected cleanup.bat exit code: $LASTEXITCODE. Output: $json"
        return ($json | ConvertFrom-Json)
    } finally {
        $env:Path = $originalPath
        Pop-Location
    }
}

try {
    & git -C $fixture init --quiet
    Assert ($LASTEXITCODE -eq 0) 'Git fixture failed.'
    Write-Fixture '.gitignore' "/tmp/`n/target/"
    Write-Fixture 'notes.md' 'Keep target/packages/development/sample/1.0.1 for regression.'
    New-Item -ItemType Directory -Path (Split-Path -Parent $script) | Out-Null
    Copy-Item -LiteralPath (Join-Path $repo 'scripts/cleanup.ps1') -Destination $script
    Copy-Item -LiteralPath (Join-Path $repo 'cleanup.bat') -Destination $batch
    Write-Fixture 'tmp/qa-finished/data.txt' 'generated data'
    Write-Fixture 'tmp/qa-tracked/source.txt' 'tracked source'
    & git -C $fixture add -- .gitignore notes.md
    Assert ($LASTEXITCODE -eq 0) 'Git fixture files failed.'
    & git -C $fixture add -f -- tmp/qa-tracked/source.txt
    Assert ($LASTEXITCODE -eq 0) 'Tracked file fixture failed.'
    foreach ($version in '1.0.0', '1.0.1', '1.0.2') {
        $path = "target/packages/development/sample/$version"
        Write-Fixture "$path/module.json" (@{schema=1;id='sample';version=$version;target='windows-x86_64';entrypoint='bin/service.exe'} | ConvertTo-Json -Compress)
        Write-Fixture "$path/bin/service.exe" 'mock binary'
    }
    for ($i = 1; $i -le 4; $i++) {
        $path = Join-Path $fixture "target/debug/incremental/lazybuddy-$($i.ToString('D13'))"
        Write-Fixture "target/debug/incremental/lazybuddy-$($i.ToString('D13'))/s-example/cache.bin" 'generated cache'
        $stamp = [DateTime]::UtcNow.AddDays($(if ($i -eq 2) {-1} else {-13 + $i}))
        Get-ChildItem -Force -Recurse -LiteralPath $path | ForEach-Object { $_.LastWriteTimeUtc = $stamp }
        (Get-Item -LiteralPath $path).LastWriteTimeUtc = $stamp
    }
    Write-Fixture 'tmp/link-target/keep.txt' 'keep through reparse point'
    New-Item -ItemType Directory -Path (Split-Path -Parent $junction) | Out-Null
    New-Item -ItemType Junction -Path $junction -Target (Join-Path $fixture 'tmp/link-target') | Out-Null

    $preview = Run-Batch 0
    Assert ($preview.mode -eq 'preview' -and $preview.removed_bytes -eq 0) 'Default cleanup modified files.'
    $caches = @($preview.entries | Where-Object status -EQ 'candidate')
    Assert ($caches.Count -eq 2 -and $caches[0].path -like '*0000000000003' -and $caches[1].path -like '*0000000000001') 'Cache retention is wrong.'

    $blocked = Run-Cleanup 1 {
        param($script)
        & $script -ExpiredRun @('tmp/qa-linked','tmp/qa-tracked','tmp/qa-finished/../../docs') `
            -RetiredPackage @('target/packages/development/sample/1.0.2','target/packages/development/sample/1.0.1')
    }
    $skips = @($blocked.entries | Where-Object status -EQ 'skipped')
    Assert ($skips.Count -eq 5) 'Expected rejection for link, tracked, escaped, latest and referenced paths.'

    $result = Run-Batch 0 @('-Apply', '-ExpiredRun', 'tmp/qa-finished', '-RetiredPackage', 'target/packages/development/sample/1.0.0')
    Assert ($result.mode -eq 'apply' -and $result.removed_bytes -gt 0) 'Apply returned no removals.'
    Assert (@($result.entries | Where-Object status -EQ 'removed').Count -eq 4) 'Wrong number of removals.'
    Assert (!(Test-Path -LiteralPath (Join-Path $fixture 'tmp/qa-finished'))) 'Finished fixture remains.'
    Assert (Test-Path -LiteralPath (Join-Path $fixture 'tmp/link-target/keep.txt')) 'Link target was modified.'
    Assert (Test-Path -LiteralPath (Join-Path $fixture 'tmp/qa-tracked/source.txt')) 'Tracked file was removed.'
    Assert (Test-Path -LiteralPath (Join-Path $fixture 'target/packages/development/sample/1.0.2/bin/service.exe')) 'Latest package was removed.'
    Assert (@((Run-Cleanup 0 {param($script) & $script}).entries | Where-Object status -EQ 'candidate').Count -eq 0) 'Second preview should have no candidates.'
    $absent = Run-Cleanup 0 {param($script) & $script -Apply -ExpiredRun 'tmp/qa-finished'}
    Assert ($absent.entries[0].status -eq 'missing' -and $absent.removed_bytes -eq 0) 'Reapplying cleanup should be harmless.'

    # Automatic tmp cleanup preserves reports, unknown files and referenced trees.
    foreach ($name in 'expired','recent','touched','referenced','secret','report') {
        Write-Fixture "tmp/qa-$name/data.txt" 'generated data'
    }
    Write-Fixture 'tmp/qa-secret/token.json' 'synthetic secret'
    Write-Fixture 'tmp/qa-report/report.json' '{"passed":true}'
    Write-Fixture 'tmp/profiles/expired/data.txt' 'synthetic profile'
    Write-Fixture 'tmp/verification-old/service.exe' 'generated binary'
    Write-Fixture 'tmp/verification-old/service.pdb' 'generated symbols'
    Write-Fixture 'tmp/verification-old/report.json' '{"passed":true}'
    Write-Fixture 'tmp/verification-old/probe.py' '# keep unknown source'
    Write-Fixture 'tmp/verification-kept/service.exe' 'referenced binary'
    Write-Fixture 'tmp/unknown.exe' 'unknown output'
    Add-Content -LiteralPath (Join-Path $fixture 'notes.md') -Value 'Keep tmp/qa-referenced and tmp/verification-kept for regression.'
    foreach ($name in 'tmp/qa-expired','tmp/qa-touched','tmp/qa-referenced','tmp/qa-secret','tmp/qa-report','tmp/profiles/expired','tmp/verification-old','tmp/verification-kept','tmp/unknown.exe') {
        $path = Join-Path $fixture $name
        Get-ChildItem -Force -Recurse -LiteralPath $path | ForEach-Object { $_.LastWriteTimeUtc = [DateTime]::UtcNow.AddDays(-9) }
        (Get-Item -LiteralPath $path).LastWriteTimeUtc = [DateTime]::UtcNow.AddDays(-9)
    }
    (Get-Item -LiteralPath (Join-Path $fixture 'tmp/qa-touched/data.txt')).LastWriteTimeUtc = [DateTime]::UtcNow
    $automatic = Run-Batch 0
    $temporary = @($automatic.entries | Where-Object { $_.kind -eq 'expired_tmp' -and $_.status -eq 'candidate' })
    Assert ($temporary.Count -eq 4) 'Expected expired QA/profile and generated binary/symbol candidates.'
    Assert (Test-Path -LiteralPath (Join-Path $fixture 'tmp/qa-expired/data.txt')) 'Preview removed temporary files.'
    $automaticApply = Run-Batch 0 @('-Apply')
    Assert (@($automaticApply.entries | Where-Object status -EQ 'removed').Count -eq 4) 'Automatic tmp removal count is wrong.'
    foreach ($name in 'tmp/qa-recent/data.txt','tmp/qa-touched/data.txt','tmp/qa-referenced/data.txt','tmp/qa-secret/token.json','tmp/qa-report/report.json','tmp/verification-old/report.json','tmp/verification-old/probe.py','tmp/verification-kept/service.exe','tmp/unknown.exe') {
        Assert (Test-Path -LiteralPath (Join-Path $fixture $name)) "Protected tmp content was removed: $name"
    }
    Assert (@((Run-Batch 0 @('-Apply')).entries | Where-Object status -EQ 'removed').Count -eq 0) 'Automatic cleanup is not idempotent.'

    Write-Fixture 'tmp/qa-active/hold.ps1' @'
$ready = Join-Path $PSScriptRoot 'ready'
[IO.File]::WriteAllText($ready, '')
for ($i = 0; $i -lt 300; $i++) {
    if (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'done')) { exit 0 }
    Start-Sleep -Milliseconds 100
}
exit 1
'@
    $holdScript = Join-Path $fixture 'tmp/qa-active/hold.ps1'
    $worker = Start-Process -FilePath $powershell -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"{0}"' -f $holdScript) -WindowStyle Hidden -PassThru
    try {
        $until = [DateTime]::UtcNow.AddSeconds(5)
        while (!(Test-Path -LiteralPath (Join-Path $fixture 'tmp/qa-active/ready'))) {
            if ($worker.HasExited -or [DateTime]::UtcNow -gt $until) { throw 'Test process did not become ready.' }
            Start-Sleep -Milliseconds 100
        }
        $busy = Run-Batch 1 @('-Apply', '-ExpiredRun', 'tmp/qa-active')
        Assert ($busy.entries[0].status -eq 'failed' -and $busy.entries[0].reason -match 'process.*using') 'Active run was not recognized.'
        Assert (!$worker.HasExited) 'Cleanup stopped the test process.'
    } finally {
        Write-Fixture 'tmp/qa-active/done' ''
        Assert ($worker.WaitForExit(5000) -and $worker.ExitCode -eq 0) 'Test process did not shut down normally.'
        $worker.Dispose()
    }
    'Workspace cleanup preview, apply, retention, references and path guards passed.'
} finally {
    $resolved = (Resolve-Path -LiteralPath $fixture).Path
    if ((Split-Path -Parent $resolved) -ne (Resolve-Path -LiteralPath $tmp).Path -or
        (Split-Path -Leaf $resolved) -notmatch '^qa-cleanup-[a-f0-9]{32}$') { throw 'Unexpected test cleanup path.' }
    if (Test-Path -LiteralPath $junction) {
        $item = Get-Item -Force -LiteralPath $junction
        Assert ($item.LinkType -eq 'Junction') 'Unexpected test link type.'
        $item.Delete()
    }
    Remove-Item -LiteralPath $resolved -Recurse -Force
}
