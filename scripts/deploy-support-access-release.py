"""Publish a prepared support-access portal release after verifying the live baseline."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
from datetime import datetime, timezone


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    stage = Path(sys.argv[1]).resolve()
    live = Path('/var/www/portal')
    manifest = json.loads((stage / 'release-manifest.json').read_text())
    tag = manifest['tag']
    if tag != 'support-access-20261219-r1':
        raise RuntimeError('Unexpected support-access release.')
    if shutil.disk_usage(live).free < 5 * 1024 ** 3:
        raise RuntimeError('At least 5 GiB of free disk is required.')
    for name, expected in manifest['baseline']['files'].items():
        if digest(live / name) != expected:
            raise RuntimeError(f'Live portal changed; take a new snapshot: {name}')
    for name, expected in manifest['hashes'].items():
        if name != 'index.html' and (not name.startswith('assets/') or '/' in name[7:]):
            raise RuntimeError(f'Unexpected release path: {name}')
        if digest(stage / 'portal' / name) != expected:
            raise RuntimeError(f'Staged file changed: {name}')
        if name != 'index.html' and (live / name).exists() and digest(live / name) != expected:
            raise RuntimeError(f'Release would overwrite an existing asset: {name}')
    backup = Path('/home/george/dashboard-backups') / tag
    backup.mkdir(parents=True, exist_ok=True)
    previous = backup / 'index.html'
    if previous.exists():
        raise RuntimeError('A backup already exists for this release.')
    shutil.copy2(live / 'index.html', previous)
    for name, expected in manifest['hashes'].items():
        if name == 'index.html':
            continue
        destination = live / name
        if not destination.exists():
            temporary = destination.with_name(destination.name + '.tmp')
            shutil.copyfile(stage / 'portal' / name, temporary)
            temporary.chmod(0o644)
            os.replace(temporary, destination)
        if digest(destination) != expected:
            raise RuntimeError(f'Uploaded asset differs: {name}')
    # Confirm the entry point again immediately before activation.
    if digest(live / 'index.html') != manifest['baseline']['files']['index.html']:
        raise RuntimeError('The live entry point changed during staging.')
    temporary = live / f'index.{tag}.tmp'
    shutil.copyfile(stage / 'portal/index.html', temporary)
    temporary.chmod(0o644)
    os.replace(temporary, live / 'index.html')
    if digest(live / 'index.html') != manifest['hashes']['index.html']:
        raise RuntimeError('Published entry point verification failed.')
    receipt = {'tag': tag, 'verifiedAt': datetime.now(timezone.utc).isoformat(),
               'backup': str(previous), 'files': len(manifest['hashes']),
               'entryHash': digest(live / 'index.html')}
    (stage / 'deployment-receipt.json').write_text(json.dumps(receipt, indent=2))
    print(json.dumps(receipt))


if __name__ == '__main__':
    main()
