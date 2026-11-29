"""Verify the module catalog and signature stored in the exact release commit."""

import argparse
import json
from pathlib import Path, PurePosixPath
import subprocess
from urllib.parse import urlsplit

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

ROOT = Path(__file__).resolve().parents[1]


def verify_commit(revision, root=ROOT):
    commit = subprocess.check_output(
        ['git', 'rev-parse', '--verify', '--end-of-options', f'{revision}^{{commit}}'], cwd=root,
    ).decode('ascii').strip()

    def blob(path):
        result = subprocess.run(['git', 'cat-file', 'blob', f'{commit}:{path}'], cwd=root, capture_output=True)
        if result.returncode:
            raise ValueError(
                f'{commit[:12]} is missing {path}; commit the trust configuration, catalog and signature before pushing'
            )
        return result.stdout

    source = json.loads(blob('module-catalog.json'))
    url = urlsplit(source['url'])
    name = PurePosixPath(url.path).name
    if url.scheme != 'https' or not url.netloc or not name.endswith('.json'):
        raise ValueError('module-catalog.json must reference an HTTPS JSON catalog')
    path = f'docs/modules/{name}'
    payload = blob(path)
    signature = blob(path + '.sig')
    try:
        Ed25519PublicKey.from_public_bytes(bytes(source['public_key'])).verify(signature, payload)
    except (InvalidSignature, ValueError, TypeError, KeyError) as error:
        raise ValueError(f'{commit[:12]} has an invalid signature for {path}') from error
    return path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('revision')
    args = parser.parse_args()
    try:
        path = verify_commit(args.revision)
    except (ValueError, TypeError, KeyError, AttributeError, subprocess.CalledProcessError) as error:
        parser.exit(1, f'Release catalog check failed: {error}\n')
    print(f'Verified {path} in {args.revision}')


if __name__ == '__main__':
    main()
