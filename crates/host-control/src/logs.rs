//! Host-owned, readable per-run log. Services only return structured diagnostics.
use serde_json::Value;
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Seek, SeekFrom, Write},
    os::windows::fs::{MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicU64, Ordering},
        mpsc,
    },
    time::Duration,
};
static WRITER: Mutex<()> = Mutex::new(());
static EVENTS: OnceLock<Option<EventWriter>> = OnceLock::new();
static SEQUENCE: AtomicU64 = AtomicU64::new(0);
const ACTIVE_BYTES: u64 = 4 * 1024 * 1024;
const ARCHIVE_COUNT: usize = 8;
const ARCHIVE_BYTES: u64 = ACTIVE_BYTES * ARCHIVE_COUNT as u64;
pub fn next_id() -> u64 {
    SEQUENCE.fetch_add(1, Ordering::Relaxed) + 1
}
enum Event {
    Line(String),
    Flush(mpsc::Sender<()>),
}
struct EventWriter {
    sender: mpsc::SyncSender<Event>,
    dropped: Arc<AtomicU64>,
}
impl EventWriter {
    fn start(directory: PathBuf) -> io::Result<Self> {
        let (sender, receiver) = mpsc::sync_channel(128);
        let dropped = Arc::new(AtomicU64::new(0));
        let lost = dropped.clone();
        std::thread::Builder::new()
            .name("host-events".into())
            .spawn(move || {
                while let Ok(event) = receiver.recv() {
                    let count = lost.swap(0, Ordering::Relaxed);
                    if count > 0 {
                        let _ = write(
                            &directory,
                            &format!(
                                "[{}] [WARN] [宿主] 日志队列已满 dropped_events={}\n",
                                now().0,
                                count
                            ),
                            false,
                        );
                    }
                    match event {
                        Event::Line(text) => {
                            let _ = write(&directory, &text, false);
                        }
                        Event::Flush(done) => {
                            let _ = done.send(());
                        }
                    }
                }
            })?;
        Ok(Self { sender, dropped })
    }
    fn line(&self, text: String) -> bool {
        if self.sender.try_send(Event::Line(text)).is_err() {
            self.dropped.fetch_add(1, Ordering::Relaxed);
            return false;
        }
        true
    }
    fn flush(&self) -> io::Result<()> {
        let (sender, receiver) = mpsc::channel();
        self.sender
            .send(Event::Flush(sender))
            .map_err(|_| io::Error::other("event writer closed"))?;
        receiver
            .recv_timeout(Duration::from_secs(2))
            .map_err(|_| io::Error::other("event writer flush timed out"))
    }
}
fn now() -> (String, String) {
    let mut t = windows_sys::Win32::Foundation::SYSTEMTIME::default();
    unsafe { windows_sys::Win32::System::SystemInformation::GetLocalTime(&mut t) };
    (
        format!(
            "{:04}-{:02}-{:02} {:02}:{:02}:{:02}.{:03}",
            t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond, t.wMilliseconds
        ),
        format!(
            "{:04}{:02}{:02}{:02}{:02}",
            t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute
        ),
    )
}
pub fn root() -> io::Result<PathBuf> {
    Ok(crate::data_dir()?.join("logs"))
}
pub struct Session {
    directory: PathBuf,
    _lease: File,
}
impl Session {
    pub fn finish(&self) -> io::Result<()> {
        if let Some(Some(writer)) = EVENTS.get() {
            let _ = writer.flush();
        }
        let (_, stamp) = now();
        write(
            &self.directory,
            &format!("[{}] [INFO] [宿主] 应用退出 closed_at={}\n", now().0, stamp),
            true,
        )
    }
}
pub fn begin() -> io::Result<Session> {
    let directory = root()?;
    let session = begin_in(&directory)?;
    EVENTS.get_or_init(|| EventWriter::start(directory).ok());
    Ok(session)
}
fn begin_in(directory: &Path) -> io::Result<Session> {
    fs::create_dir_all(directory)?;
    let lease = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .share_mode(0)
        .open(directory.join("LB.session"))?;
    let _guard = WRITER
        .lock()
        .map_err(|_| io::Error::other("log writer unavailable"))?;
    let path = directory.join("LB.log");
    if path.exists() {
        let mut file = File::open(&path)?;
        let size = file.metadata()?.len();
        file.seek(SeekFrom::Start(size.saturating_sub(16384)))?;
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes)?;
        let tail = String::from_utf8_lossy(&bytes);
        drop(file);
        let stamp = tail
            .lines()
            .rev()
            .find_map(|line| {
                line.split_once("closed_at=")
                    .map(|(_, s)| s.trim())
                    .filter(|s| s.len() == 12 && s.bytes().all(|c| c.is_ascii_digit()))
            })
            .map(str::to_owned)
            .unwrap_or_else(|| format!("unclean_{}", now().1));
        archive(directory, &path, &stamp, size)?;
    } else {
        prune_archives(directory, None)?;
    }
    File::create(&path)?;
    append_unlocked(
        directory,
        &format!("[{}] [INFO] [宿主] 应用启动\n", now().0),
        false,
    )?;
    Ok(Session {
        directory: directory.to_owned(),
        _lease: lease,
    })
}
fn archive_name(name: &str) -> bool {
    let Some(stamp) = name
        .strip_prefix("LB_backup_")
        .and_then(|s| s.strip_suffix(".log"))
    else {
        return false;
    };
    let stamp = stamp
        .strip_prefix("unclean_")
        .or_else(|| stamp.strip_prefix("roll_"))
        .unwrap_or(stamp);
    let (minute, serial) = stamp.split_once('_').unwrap_or((stamp, "1"));
    minute.len() == 12
        && minute.bytes().all(|c| c.is_ascii_digit())
        && serial
            .parse::<u32>()
            .is_ok_and(|n| n > 0 && n.to_string() == serial)
}
fn prune_archives(directory: &Path, reserve: Option<u64>) -> io::Result<()> {
    let mut archives = Vec::new();
    for entry in fs::read_dir(directory)? {
        let entry = entry?;
        if !entry.file_name().to_str().is_some_and(archive_name) {
            continue;
        }
        let metadata = entry.metadata()?;
        // Do not delete reparse points even if they look like our own archives.
        if metadata.is_file() && metadata.file_attributes() & 0x400 == 0 {
            archives.push((metadata.modified().ok(), entry.path(), metadata.len()));
        }
    }
    archives.sort_unstable();
    let mut count = archives.len() + usize::from(reserve.is_some());
    let mut bytes = archives
        .iter()
        .map(|(_, _, size)| *size as u128)
        .sum::<u128>()
        + u128::from(reserve.unwrap_or(0));
    for (_, path, size) in archives {
        if count <= ARCHIVE_COUNT && bytes <= u128::from(ARCHIVE_BYTES) {
            break;
        }
        match fs::remove_file(path) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
        count -= 1;
        bytes -= u128::from(size);
    }
    Ok(())
}
fn archive(directory: &Path, path: &Path, stamp: &str, size: u64) -> io::Result<()> {
    prune_archives(directory, Some(size.min(ACTIVE_BYTES)))?;
    for n in 0..=ARCHIVE_COUNT {
        let suffix = if n == 0 {
            String::new()
        } else {
            format!("_{n}")
        };
        let backup = directory.join(format!("LB_backup_{stamp}{suffix}.log"));
        // Reparse points and files outside retention ownership still reserve their names.
        match fs::symlink_metadata(&backup) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                if size <= ACTIVE_BYTES {
                    return fs::rename(path, backup);
                }
                // Keep the latest complete lines from legacy files that predate size limits.
                let mut source = File::open(path)?;
                source.seek(SeekFrom::Start(size - ACTIVE_BYTES))?;
                let mut tail = Vec::new();
                source.take(ACTIVE_BYTES).read_to_end(&mut tail)?;
                let start = tail
                    .iter()
                    .position(|&byte| byte == b'\n')
                    .map_or(tail.len(), |n| n + 1);
                let mut destination = OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&backup)?;
                let saved = destination
                    .write_all(&tail[start..])
                    .and_then(|()| destination.sync_data());
                drop(destination);
                if let Err(error) = saved.and_then(|()| fs::remove_file(path)) {
                    let _ = fs::remove_file(backup);
                    return Err(error);
                }
                return Ok(());
            }
            Err(error) => return Err(error),
            Ok(_) => {}
        }
    }
    Err(io::Error::new(
        io::ErrorKind::AlreadyExists,
        "log archive names unavailable",
    ))
}
// Project only the public diagnostic schema. Never log arbitrary API replies/resources.
fn diagnostic(value: &Value) -> Value {
    let mut result = serde_json::Map::new();
    for key in [
        "event",
        "stage",
        "mode",
        "quality",
        "exception_type",
        "cause_type",
        "network_kind",
        "upstream_code",
        "upstream_stage",
        "stack_origin",
        "kind",
        "phase",
    ] {
        if let Some(text) = value[key]
            .as_str()
            .filter(|s| s.len() <= 80 && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_'))
        {
            result.insert(key.into(), Value::from(text));
        }
    }
    for key in ["source_host", "target_host"] {
        if let Some(text) = value[key].as_str().filter(|s| {
            s.len() <= 253
                && s.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'.' || c == b'-')
        }) {
            result.insert(key.into(), Value::from(text));
        }
    }
    for (key, allowed) in [
        (
            "upstream_kind",
            &[
                "unknown",
                "auth",
                "rate_limited",
                "content_gone",
                "param",
                "challenge",
                "client_rejected",
                "device_rejected",
                "end_of_list",
                "http",
                "empty_response",
                "invalid_response",
            ][..],
        ),
        (
            "validation_reason",
            &[
                "account_response_invalid",
                "account_rejected",
                "progress_rejected",
                "progress_invalid",
                "progress_incomplete",
                "progress_not_confirmed",
                "favorites_rejected",
                "favorites_invalid",
                "favorites_incomplete",
                "favorites_not_confirmed",
            ][..],
        ),
    ] {
        if let Some(text) = value[key].as_str().filter(|s| allowed.contains(s)) {
            result.insert(key.into(), Value::from(text));
        }
    }
    if let Some(code) = value["upstream_business_code"]
        .as_i64()
        .and_then(|n| i32::try_from(n).ok())
        .filter(|&n| n != 0)
    {
        result.insert("upstream_business_code".into(), Value::from(code));
    }
    if let Some(series) = value["series"]
        .as_str()
        .filter(|s| s.len() <= 32 && s.bytes().all(|c| c.is_ascii_digit()))
    {
        result.insert("series".into(), Value::from(series));
    }
    for (key, max) in [
        ("episode", 9999),
        ("http_status", 599),
        ("body_bytes", 8 * 1024 * 1024 + 1),
        ("browser_code", 4),
        ("hop", 6),
        ("occurred_at_ms", 253402300799999),
        ("pid", u32::MAX as u64),
        ("range_start", 128 * 1024 * 1024),
        ("range_end", 128 * 1024 * 1024),
    ] {
        if let Some(n) = value[key].as_u64().filter(|n| *n <= max) {
            result.insert(key.into(), Value::from(n));
        }
    }
    if let Some(b) = value["body_read_ok"].as_bool() {
        result.insert("body_read_ok".into(), Value::from(b));
    }
    for key in [
        "os_errno",
        "winerror",
        "tls_verify_code",
        "helper_exit_code",
    ] {
        if let Some(n) = value[key]
            .as_i64()
            .filter(|n| (-2147483648..=4294967295).contains(n))
        {
            result.insert(key.into(), Value::from(n));
        }
    }
    let mut headers = serde_json::Map::new();
    for (key, allowed) in [
        (
            "http_version",
            &[
                "http/1.0", "http/1.1", "http/2.0", "http/3.0", "absent", "other",
            ][..],
        ),
        (
            "content_type",
            &[
                "application/json",
                "application/x-protobuf",
                "text/html",
                "application/octet-stream",
                "absent",
                "other",
            ][..],
        ),
        (
            "content_encoding",
            &["gzip", "br", "deflate", "identity", "absent", "other"][..],
        ),
        (
            "transfer_encoding",
            &["chunked", "identity", "absent", "other"][..],
        ),
    ] {
        if let Some(text) = value["response_meta"][key]
            .as_str()
            .filter(|s| allowed.contains(s))
        {
            headers.insert(key.into(), Value::from(text));
        }
    }
    for key in ["uncompressed", "request_id_present", "location_present"] {
        if let Some(b) = value["response_meta"][key].as_bool() {
            headers.insert(key.into(), Value::from(b));
        }
    }
    for key in ["declared_length", "date_delta_seconds"] {
        if let Some(n) = value["response_meta"][key].as_i64() {
            headers.insert(key.into(), Value::from(n));
        }
    }
    if !headers.is_empty() {
        result.insert("response_meta".into(), Value::Object(headers));
    }
    let stack: Vec<Value> = value["stack"]
        .as_array()
        .into_iter()
        .flatten()
        .take(6)
        .filter_map(|row| {
            let file = row["file"].as_str().filter(|s| {
                s.len() <= 128
                    && s.bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
            })?;
            let function = row["function"].as_str().filter(|s| {
                s.len() <= 128
                    && s.bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"_<>.:$-".contains(&c))
            })?;
            let line = row["line"].as_u64()?;
            Some(serde_json::json!({"file":file,"function":function,"line":line}))
        })
        .collect();
    if !stack.is_empty() {
        result.insert("stack".into(), Value::Array(stack));
    }
    Value::Object(result)
}
#[track_caller]
pub fn api_error(module: &str, method: &str, code: &str, details: &Value, context: Value) {
    record(
        module,
        "api_failed",
        serde_json::json!({"接口":method,"错误码":code,"诊断":diagnostic(details),"请求":request_context(&context)}),
    );
}
fn reply_failure(reply: &Value) -> Option<(&str, &Value)> {
    let failure = if reply["ok"] == false {
        &reply["error"]
    } else if reply["data"]["status"] == "failed" {
        &reply["data"]
    } else {
        return None;
    };
    let code = failure["code"]
        .as_str()
        .or_else(|| failure["error"].as_str())
        .unwrap_or("service_failed");
    let code = if code.len() <= 80
        && !code.is_empty()
        && code.bytes().all(|c| c.is_ascii_lowercase() || c == b'_')
    {
        code
    } else {
        "service_failed"
    };
    Some((code, &failure["diagnostic"]))
}
/// Both direct failures and completed asynchronous jobs share this diagnostic boundary.
#[track_caller]
pub fn service_reply(module: &str, method: &str, reply: &Value, context: Value) {
    if let Some((code, details)) = reply_failure(reply) {
        api_error(module, method, code, details, context);
    }
}
/// Return the same bounded diagnostic text that was recorded, for error copying.
#[track_caller]
pub fn frontend_error(module: &str, stack: &Value, browser_code: Option<u8>) -> String {
    let value = serde_json::json!({"错误码":"frontend_error","前端":diagnostic(&serde_json::json!({"stack":stack,"browser_code":browser_code}))});
    let text = format_record(
        module,
        "frontend_error",
        &value,
        "ERROR",
        std::panic::Location::caller(),
    );
    let _ = root().and_then(|root| write(&root, &text, false));
    text
}
fn request_context(value: &Value) -> Value {
    let mut result = serde_json::Map::new();
    for key in ["id", "elapsed_ms", "epoch", "generation", "job"] {
        if let Some(n) = value[key].as_u64() {
            result.insert(key.into(), Value::from(n));
        }
    }
    if let Some(source) = value["source"].as_str().filter(|s| {
        s.len() <= 64
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
    }) {
        result.insert("source".into(), Value::from(source));
    }
    if let Some(direct) = value["direct"].as_bool() {
        result.insert("direct".into(), Value::from(direct));
    }
    Value::Object(result)
}
fn clean(value: &str) -> String {
    value
        .chars()
        .take(512)
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect()
}
fn fields(value: &Value, prefix: &str, output: &mut String, depth: usize) {
    if depth > 6 {
        return;
    }
    match value {
        Value::Object(map) => {
            for (key, value) in map {
                let key = if prefix.is_empty() {
                    key.clone()
                } else {
                    format!("{prefix}.{}", clean(key))
                };
                let key = key
                    .replace("body_read_ok", "读取完成")
                    .replace("body_bytes", "响应体字节")
                    .replace("http_status", "HTTP状态")
                    .replace("response_meta", "响应头")
                    .replace("stage", "阶段")
                    .replace("quality", "清晰度")
                    .replace("episode", "集数");
                fields(value, &key, output, depth + 1)
            }
        }
        Value::Array(rows) if prefix.ends_with("stack") => {
            for row in rows.iter().take(6) {
                if let (Some(file), Some(line), Some(function)) = (
                    row["file"].as_str(),
                    row["line"].as_u64(),
                    row["function"].as_str(),
                ) {
                    output.push_str(&format!(
                        "  {}位置：{}:{}（{}）\n",
                        if prefix.starts_with("前端") {
                            "前端"
                        } else {
                            "服务"
                        },
                        clean(file),
                        line,
                        clean(function)
                    ));
                }
            }
        }
        Value::Array(rows) => {
            for (i, row) in rows.iter().take(6).enumerate() {
                fields(row, &format!("{prefix}[{i}]"), output, depth + 1)
            }
        }
        Value::Null => {}
        _ => {
            let text = match value {
                Value::String(s) => clean(s),
                Value::Bool(b) => {
                    if *b {
                        "是".into()
                    } else {
                        "否".into()
                    }
                }
                _ => value.to_string(),
            };
            output.push_str(&format!("  {}：{}\n", clean(prefix), text));
        }
    }
}
#[track_caller]
pub fn record(module: &str, event: &str, value: Value) {
    let caller = std::panic::Location::caller();
    let text = format_record(module, event, &value, "ERROR", caller);
    if text.len() <= 128 * 1024 {
        let _ = root().and_then(|root| write(&root, &text, false));
    }
}
/// Low-volume lifecycle events; native callbacks never wait for disk I/O.
#[track_caller]
pub fn event(module: &str, event: &str, value: Value) {
    if let Some(Some(writer)) = EVENTS.get() {
        let text = format_record(
            module,
            event,
            &value,
            "INFO",
            std::panic::Location::caller(),
        );
        if text.len() <= 16 * 1024 {
            writer.line(text);
        }
    }
}
fn format_record(
    module: &str,
    event: &str,
    value: &Value,
    level: &str,
    caller: &std::panic::Location<'_>,
) -> String {
    let name = match module {
        "news" => "新闻",
        "hongguo" => "红果",
        "host" => "宿主",
        other => other,
    };
    let description = match event {
        "source_failed" => "新闻取数失败",
        "api_failed" => "接口调用失败",
        "update_check_failed" => "更新检查失败",
        other => other,
    };
    let mut text = format!(
        "[{}] [{}] [{}] #{} {}:{} {}\n",
        now().0,
        level,
        clean(name),
        next_id(),
        caller.file(),
        caller.line(),
        clean(description)
    );
    fields(value, "", &mut text, 0);
    if level == "ERROR" {
        text.push_str("  宿主记录堆栈（记录点，非服务异常原点）：\n");
        // Force capture regardless of RUST_BACKTRACE; never includes exception values or locals.
        for line in std::backtrace::Backtrace::force_capture()
            .to_string()
            .lines()
            .take(48)
        {
            text.push_str("    ");
            text.push_str(&clean(line));
            text.push('\n');
        }
    }
    text
}
fn write(directory: &Path, text: &str, sync: bool) -> io::Result<()> {
    let _guard = WRITER
        .lock()
        .map_err(|_| io::Error::other("log writer unavailable"))?;
    append_unlocked(directory, text, sync)
}
fn append_unlocked(directory: &Path, text: &str, sync: bool) -> io::Result<()> {
    fs::create_dir_all(directory)?;
    let path = directory.join("LB.log");
    match fs::metadata(&path) {
        Ok(metadata) if metadata.len().saturating_add(text.len() as u64) > ACTIVE_BYTES => {
            archive(
                directory,
                &path,
                &format!("roll_{}", now().1),
                metadata.len(),
            )?;
        }
        Ok(_) => {}
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(error),
    }
    let mut file = OpenOptions::new().create(true).append(true).open(path)?;
    file.write_all(text.as_bytes())?;
    if sync {
        file.sync_data()?
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn direct_and_async_failures_keep_diagnostics_but_success_is_quiet() {
        let detail = json!({"stack_origin":"error_boundary","stack":[{"file":"worker.rs","function":"run","line":42,"locals":"SECRET"}]});
        for reply in [
            json!({"ok":false,"error":{"code":"parse_failed","diagnostic":detail}}),
            json!({"ok":true,"data":{"status":"failed","error":"parse_failed","diagnostic":detail}}),
        ] {
            let (code, raw) = reply_failure(&reply).unwrap();
            assert_eq!(code, "parse_failed");
            let safe = diagnostic(raw);
            assert_eq!(safe["stack"][0]["line"], 42);
            assert_eq!(safe["stack_origin"], "error_boundary");
            assert!(!safe.to_string().contains("SECRET"));
        }
        assert!(reply_failure(&json!({"ok":true,"data":{"status":"pending"}})).is_none());
    }
    #[test]
    fn errors_always_include_a_host_stack_without_environment_opt_in() {
        let text = format_record(
            "host",
            "test_failure",
            &json!({}),
            "ERROR",
            std::panic::Location::caller(),
        );
        assert!(text.contains("宿主记录堆栈"));
        assert!(text.contains("format_record"), "{text}");
        let info = format_record(
            "host",
            "test_info",
            &json!({}),
            "INFO",
            std::panic::Location::caller(),
        );
        assert!(!info.contains("宿主记录堆栈"));
    }
    #[test]
    fn events_are_ordered_and_flushed_before_exit() {
        let directory = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../tmp")
            .join(format!("qa-event-log-{}", std::process::id()));
        let writer = EventWriter::start(directory.clone()).unwrap();
        assert!(writer.line("first\n".into()));
        assert!(writer.line("second\n".into()));
        writer.flush().unwrap();
        assert_eq!(
            fs::read_to_string(directory.join("LB.log")).unwrap(),
            "first\nsecond\n"
        );
        drop(writer);
        fs::remove_file(directory.join("LB.log")).unwrap();
        fs::remove_dir(directory).unwrap();
    }
    #[test]
    fn full_event_queue_does_not_block_and_counts_lost_events() {
        let (sender, _receiver) = mpsc::sync_channel(1);
        let writer = EventWriter {
            sender,
            dropped: Arc::new(AtomicU64::new(0)),
        };
        assert!(writer.line("first".into()));
        assert!(!writer.line("overflow".into()));
        assert_eq!(writer.dropped.load(Ordering::Relaxed), 1);
    }
    #[test]
    fn request_context_does_not_log_credentials_or_addresses() {
        let context = request_context(
            &json!({"id":7,"elapsed_ms":120,"epoch":3,"direct":true,"cookie":"SECRET","url":"SECRET","generation":"SECRET"}),
        );
        assert_eq!(
            context,
            json!({"id":7,"elapsed_ms":120,"epoch":3,"direct":true})
        );
    }
    #[test]
    fn restart_archives_at_closed_time_and_never_overwrites() {
        let directory = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../tmp")
            .join(format!("qa-run-log-{}", std::process::id()));
        fs::create_dir(&directory).unwrap();
        let first = begin_in(&directory).unwrap();
        write(&directory, &"长日志".repeat(20000), false).unwrap();
        assert!(begin_in(&directory).is_err());
        write(&directory, "[INFO] 应用退出 closed_at=202611151024\n", true).unwrap();
        drop(first);
        let second = begin_in(&directory).unwrap();
        assert!(directory.join("LB_backup_202611151024.log").exists());
        write(&directory, "[INFO] 应用退出 closed_at=202611151024\n", true).unwrap();
        drop(second);
        let third = begin_in(&directory).unwrap();
        assert!(directory.join("LB_backup_202611151024_1.log").exists());
        third.finish().unwrap();
        drop(third);
        for entry in fs::read_dir(&directory).unwrap() {
            fs::remove_file(entry.unwrap().path()).unwrap();
        }
        fs::remove_dir(directory).unwrap();
    }
    #[test]
    fn rolls_at_size_limit_and_prunes_only_owned_archives() {
        let directory = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../tmp")
            .join(format!("qa-log-retention-{}", std::process::id()));
        let session = begin_in(&directory).unwrap();
        let active = directory.join("LB.log");
        for index in 0..ARCHIVE_COUNT {
            let path = directory.join(format!("LB_backup_2026111510{index:02}.log"));
            let file = File::create(path).unwrap();
            file.set_len(ACTIVE_BYTES).unwrap();
            file.set_times(
                fs::FileTimes::new()
                    .set_modified(std::time::UNIX_EPOCH + Duration::from_secs(index as u64 + 1000)),
            )
            .unwrap();
        }
        let foreign = directory.join("LB_backup_do_not_remove.log");
        let foreign_directory = directory.join("LB_backup_202611161010.log");
        fs::write(&foreign, "keep").unwrap();
        fs::create_dir(&foreign_directory).unwrap();
        OpenOptions::new()
            .write(true)
            .open(&active)
            .unwrap()
            .set_len(ACTIVE_BYTES)
            .unwrap();
        write(&directory, "next record\n", false).unwrap();
        assert_eq!(fs::read_to_string(&active).unwrap(), "next record\n");
        assert!(!directory.join("LB_backup_202611151000.log").exists());
        let mut files: Vec<_> = fs::read_dir(&directory)
            .unwrap()
            .flatten()
            .filter(|e| {
                e.file_type().unwrap().is_file() && e.file_name().to_str().is_some_and(archive_name)
            })
            .collect();
        assert_eq!(files.len(), ARCHIVE_COUNT);
        assert!(files.iter().any(|e| {
            e.file_name()
                .to_string_lossy()
                .starts_with("LB_backup_roll_")
        }));
        assert!(
            files
                .iter()
                .map(|e| e.metadata().unwrap().len())
                .sum::<u64>()
                <= ARCHIVE_BYTES
        );
        assert_eq!(fs::read_to_string(&foreign).unwrap(), "keep");
        assert!(foreign_directory.is_dir());
        drop(session);
        for entry in files.drain(..) {
            fs::remove_file(entry.path()).unwrap();
        }
        for path in [foreign, active, directory.join("LB.session")] {
            fs::remove_file(path).unwrap();
        }
        fs::remove_dir(foreign_directory).unwrap();
        fs::remove_dir(directory).unwrap();
    }
    #[test]
    fn startup_bounds_legacy_logs_and_keeps_the_latest_complete_line() {
        let directory = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../tmp")
            .join(format!("qa-log-legacy-{}", std::process::id()));
        fs::create_dir(&directory).unwrap();
        for serial in [1, 2] {
            let path = directory.join(format!("LB_backup_200101010100_{serial}.log"));
            let log = File::create(path).unwrap();
            log.set_len(ARCHIVE_BYTES / 2).unwrap();
        }
        let mut old = File::create(directory.join("LB.log")).unwrap();
        old.seek(SeekFrom::Start(ACTIVE_BYTES * 2)).unwrap();
        old.write_all(b"\nlatest closed_at=202611151024\n").unwrap();
        drop(old);
        let session = begin_in(&directory).unwrap();
        assert_eq!(
            fs::read_to_string(directory.join("LB_backup_202611151024.log")).unwrap(),
            "latest closed_at=202611151024\n"
        );
        assert_eq!(
            fs::read_dir(&directory)
                .unwrap()
                .flatten()
                .filter(|e| e.file_name().to_str().is_some_and(archive_name))
                .count(),
            2
        );
        drop(session);
        for entry in fs::read_dir(&directory).unwrap() {
            fs::remove_file(entry.unwrap().path()).unwrap();
        }
        fs::remove_dir(directory).unwrap();
    }
    #[test]
    fn network_diagnostics_preserve_safe_evidence_and_drop_unbounded_values() {
        let value = diagnostic(
            &json!({"network_kind":"dns","cause_type":"gaierror","os_errno":11001,"occurred_at_ms":1795939252401_u64,"pid":1234,"range_start":256,"range_end":511,"helper_exit_code":1,"upstream_code":"app_source_network_error","message":"SECRET","winerror":-99999999999_i64}),
        );
        assert_eq!(value["network_kind"], "dns");
        assert_eq!(value["os_errno"], 11001);
        assert_eq!(value["occurred_at_ms"], 1795939252401_u64);
        assert_eq!(value["range_start"], 256);
        assert_eq!(value["helper_exit_code"], 1);
        assert!(value.get("winerror").is_none());
        assert!(!value.to_string().contains("SECRET"));
    }

    #[test]
    fn progress_business_diagnostics_only_log_approved_fields() {
        let safe = diagnostic(&json!({
            "upstream_business_code":112,"upstream_kind":"client_rejected",
            "validation_reason":"progress_not_confirmed","message":"SECRET_BODY"
        }));
        assert_eq!(
            safe,
            json!({"upstream_business_code":112,"upstream_kind":"client_rejected","validation_reason":"progress_not_confirmed"})
        );
        assert_eq!(
            diagnostic(&json!({
                "upstream_business_code":4294967296_i64,"upstream_kind":"SECRET_QUERY","validation_reason":"SECRET_BODY"
            })),
            json!({})
        );
    }
    #[test]
    fn api_fields_drop_unknown_secrets_and_preserve_source_location() {
        let value = diagnostic(
            &json!({"http_status":200,"body_read_ok":true,"cookie":"SECRET","response_meta":{"content_type":"application/json","location":"SECRET"},"stack":[{"file":"app_input.py","line":37,"function":"resolve","locals":"SECRET"}]}),
        );
        let mut text = String::new();
        fields(&value, "诊断", &mut text, 0);
        assert!(!text.contains("SECRET"));
        assert!(text.contains("app_input.py:37（resolve）"));
        assert!(text.contains("HTTP状态：200"));
    }
    #[test]
    fn text_fields_are_readable_and_cannot_forge_lines() {
        let mut text = String::new();
        fields(
            &json!({"接口":"playback.status","错误":"bad\n[FAKE]"}),
            "",
            &mut text,
            0,
        );
        assert!(text.contains("接口：playback.status"));
        assert!(!text.contains("\n[FAKE]"));
    }
}
