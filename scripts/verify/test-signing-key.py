"""DPAPI identity reuse, overwrite protection and tamper rejection; no release key access."""
from pathlib import Path
import importlib.util
import shutil
import subprocess
import sys
import tempfile
import unittest
import json
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from windows_signing_key import load_key, protect
from release_catalog_check import verify_commit
ROOT = Path(__file__).resolve().parents[2]
TMP = ROOT / 'tmp'
TMP.mkdir(exist_ok=True)


class SigningKey(unittest.TestCase):
    def test_release_preflight_uses_committed_catalog_and_exact_signature(self):
        with tempfile.TemporaryDirectory(prefix='lazybuddy-catalog-commit-', dir=TMP) as directory:
            root = Path(directory)

            def git(*args):
                return subprocess.check_output(['git', *args], cwd=root)

            def commit(*paths):
                git('add', '--', *paths)
                git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
                    '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=.git/hooks', 'commit', '-qm', 'fixture')
                return git('rev-parse', 'HEAD').decode().strip()

            key = Ed25519PrivateKey.generate()
            git('init', '-q')
            (root / '.gitattributes').write_text('docs/modules/* -text\n', encoding='utf-8')
            (root / 'module-catalog.json').write_text(json.dumps({
                'url': 'https://example.invalid/modules/stable-catalog.json',
                'public_key': list(key.public_key().public_bytes_raw()),
            }), encoding='utf-8')
            incomplete = commit('module-catalog.json', '.gitattributes')
            catalog = root / 'docs/modules/stable-catalog.json'
            catalog.parent.mkdir(parents=True)
            payload = b'{"schema":1,"packages":[]}\r\n'
            catalog.write_bytes(payload)
            signature = catalog.with_suffix('.json.sig')
            signature.write_bytes(key.sign(payload))
            with self.assertRaisesRegex(ValueError, r'is missing docs/modules/stable-catalog\.json'):
                verify_commit(incomplete, root)
            git('add', '--', 'docs/modules')
            with self.assertRaisesRegex(ValueError, r'is missing docs/modules/stable-catalog\.json'):
                verify_commit('HEAD', root)
            git('reset', '-q', 'HEAD', '--', 'docs/modules')
            unsigned = commit('docs/modules/stable-catalog.json')
            with self.assertRaisesRegex(ValueError, r'is missing docs/modules/stable-catalog\.json\.sig'):
                verify_commit(unsigned, root)
            ready = commit('docs/modules/stable-catalog.json.sig')
            self.assertEqual(verify_commit(ready, root), 'docs/modules/stable-catalog.json')
            catalog.write_bytes(payload.replace(b'\r\n', b'\n'))
            tampered = commit('docs/modules')
            with self.assertRaisesRegex(ValueError, 'invalid signature'):
                verify_commit(tampered, root)

    def test_shipped_catalog_matches_trusted_public_key(self):
        from urllib.parse import urlsplit
        source = json.loads((ROOT / 'module-catalog.json').read_text(encoding='utf-8'))
        path=ROOT/'docs/modules'/Path(urlsplit(source['url']).path).name
        self.assertTrue(path.is_file(), 'active catalog is missing')
        key=Ed25519PublicKey.from_public_bytes(bytes(source['public_key']))
        key.verify(path.with_name(path.name+'.sig').read_bytes(),path.read_bytes())

    def test_reuse_and_reject_overwrite_or_corruption(self):
        with tempfile.TemporaryDirectory(prefix='lazybuddy-signing-test-',dir=TMP) as directory:
            path = Path(directory) / 'test.dpapi'
            checkout = Path(directory) / 'checkout'
            script = checkout / 'scripts/windows_signing_key.py'
            script.parent.mkdir(parents=True)
            shutil.copyfile(ROOT / 'scripts/windows_signing_key.py', script)
            spec = importlib.util.spec_from_file_location('fixture_signing_key', script)
            fixture = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(fixture)
            first = fixture.load_key(path, initialize=True)
            second = fixture.load_key(path)
            second.public_key().verify(first.sign(b'catalog'), b'catalog')
            with self.assertRaises(FileExistsError):
                fixture.load_key(path, initialize=True)
            with self.assertRaises(ValueError):
                fixture.load_key(checkout / 'forbidden.dpapi', initialize=True)
            corrupted = bytearray(path.read_bytes())
            corrupted[-1] ^= 1
            with self.assertRaises(OSError):
                protect(bytes(corrupted), decrypt=True)

    def test_reject_checkout_private_key(self):
        with self.assertRaises(ValueError):
            load_key(Path(__file__).resolve().parents[2] / 'target' / 'forbidden.dpapi')


if __name__ == '__main__':
    unittest.main()
