#!/usr/bin/env python3
"""Copy two reviewed release subtrees into a new isolated Linux directory.

No tar extraction APIs, links, overwrites, network or cleanup are used.  The
archive hash is a required caller-supplied trust anchor.  This is not an
installer and the extracted historical files are not a current release.
"""
import argparse
import hashlib
import json
import os
import re
import stat
import sys
import tarfile
from pathlib import Path

PREFIXES = (
    'application/resources/browsers/chromium_headless_shell-1234/',
    'application/node_modules/',
)
MAX_MEMBERS = 100_000
MAX_MANIFEST = 8 * 1024 * 1024
MAX_FILE = 256 * 1024 * 1024
MAX_TOTAL = 600 * 1024 * 1024
CHUNK = 1024 * 1024


def normalize(name):
    if not isinstance(name, str) or not name or '\\' in name or '\0' in name:
        raise ValueError('invalid archive path')
    if name.startswith('./'):
        name = name[2:]
    if name in ('', '.'):
        return ''
    name = name.rstrip('/')
    parts = name.split('/')
    if any(not p or p in ('.', '..') or ':' in p or len(p.encode('utf8')) > 255 for p in parts):
        raise ValueError('invalid archive path')
    if len(name.encode('utf8')) > 4096 or any(ord(c) < 32 or ord(c) == 127 for c in name):
        raise ValueError('invalid archive path')
    return name


def selected(path):
    return any(path.startswith(prefix) for prefix in PREFIXES)


def digest_file(handle):
    handle.seek(0)
    digest = hashlib.sha256()
    while True:
        data = handle.read(CHUNK)
        if not data:
            break
        digest.update(data)
    return digest.hexdigest()


def identity(info):
    # Reading may update atime; compare identity, content size and write times.
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('duplicate candidate key')
        result[key] = value
    return result


def inspect_archive(handle, external_manifest=None):
    """Validate all archive names and compare the selected members to manifest."""
    handle.seek(0)
    seen = set()
    members = {}
    raw_manifest = None
    with tarfile.open(fileobj=handle, mode='r|gz') as archive:
        for index, member in enumerate(archive, 1):
            if index > MAX_MEMBERS:
                raise ValueError('too many archive entries')
            name = normalize(member.name)
            if name in seen:
                raise ValueError('duplicate archive path')
            seen.add(name)
            if name == 'candidate.json':
                if not member.isfile() or member.size > MAX_MANIFEST:
                    raise ValueError('invalid candidate manifest')
                raw_manifest = archive.extractfile(member).read(MAX_MANIFEST + 1)
            if selected(name) and not member.isdir():
                if member.isfile():
                    members[name] = ('file', member.size, member.mode)
                elif member.issym():
                    members[name] = ('symlink', member.linkname, member.mode)
                else:
                    raise ValueError('unsupported selected archive member')
    if raw_manifest is None or len(raw_manifest) > MAX_MANIFEST:
        raise ValueError('candidate manifest missing or too large')
    if external_manifest is not None and raw_manifest != external_manifest:
        raise ValueError('external candidate differs from archive')
    data = json.loads(raw_manifest, object_pairs_hook=unique_object)
    if data.get('schemaVersion') != 1 or not isinstance(data.get('files'), list) or len(data['files']) > MAX_MEMBERS:
        raise ValueError('invalid candidate schema')
    expected = {}
    total = 0
    for entry in data['files']:
        if not isinstance(entry, dict):
            raise ValueError('invalid candidate entry')
        name = normalize(entry.get('path'))
        if name in expected:
            raise ValueError('duplicate candidate path')
        # Keep all names to detect duplicates even outside the selected roots.
        expected[name] = entry
        if not selected(name):
            continue
        actual = members.get(name)
        if entry.get('type') == 'symlink':
            if not actual or actual[0] != 'symlink' or actual[1] != entry.get('target'):
                raise ValueError('candidate link mismatch')
            continue
        if 'type' in entry and entry['type'] not in ('file',):
            raise ValueError('unsupported candidate member')
        size, digest = entry.get('bytes'), entry.get('sha256')
        if type(size) is not int or size < 0 or size > MAX_FILE or not isinstance(digest, str) or not re.fullmatch(r'[0-9a-f]{64}', digest):
            raise ValueError('invalid candidate file')
        if not actual or actual[0] != 'file' or actual[1] != size:
            raise ValueError('candidate file missing or size differs')
        total += size
        if total > MAX_TOTAL:
            raise ValueError('selected files exceed disk budget')
    if any(name not in expected for name in members):
        raise ValueError('unlisted selected archive member')
    files = {name: entry for name, entry in expected.items() if selected(name) and entry.get('type') != 'symlink'}
    if not files or not all(any(name.startswith(p) for name in files) for p in PREFIXES):
        raise ValueError('required subtree missing')
    return files, members, total


def open_directory(path):
    """Walk absolute trusted root without following any symlink component."""
    if not path.is_absolute():
        raise ValueError('root must be absolute')
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
    fd = os.open('/', flags)
    try:
        for part in path.parts[1:]:
            child = os.open(part, flags, dir_fd=fd)
            os.close(fd)
            fd = child
        return fd
    except BaseException:
        os.close(fd)
        raise


def create_parent(root_fd, parts):
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
    fd = os.dup(root_fd)
    try:
        for part in parts:
            try:
                os.mkdir(part, 0o700, dir_fd=fd)
            except FileExistsError:
                pass
            child = os.open(part, flags, dir_fd=fd)
            os.close(fd)
            fd = child
        return fd
    except BaseException:
        os.close(fd)
        raise


def extract_checked(handle, root, destination, files, members):
    if not sys.platform.startswith('linux') or not all(hasattr(os, x) for x in ('O_NOFOLLOW', 'O_DIRECTORY', 'O_CLOEXEC')):
        raise RuntimeError('secure extraction requires Linux dirfd and O_NOFOLLOW')
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,79}', destination):
        raise ValueError('destination must be a new direct-child name')
    root_fd = open_directory(root)
    dest_fd = None
    try:
        os.mkdir(destination, 0o700, dir_fd=root_fd)
        dest_fd = os.open(destination, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC, dir_fd=root_fd)
        copied = set()
        handle.seek(0)
        with tarfile.open(fileobj=handle, mode='r|gz') as archive:
            for member in archive:
                name = normalize(member.name)
                if name not in files:
                    continue
                if name in copied or not member.isfile() or member.size != files[name]['bytes']:
                    raise ValueError('archive changed during extraction')
                parts = name.split('/')
                parent_fd = create_parent(dest_fd, parts[:-1])
                try:
                    out_fd = os.open(parts[-1], os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600, dir_fd=parent_fd)
                    try:
                        digest = hashlib.sha256(); size = 0
                        with os.fdopen(out_fd, 'wb', closefd=False) as output:
                            source = archive.extractfile(member)
                            while True:
                                block = source.read(CHUNK)
                                if not block:
                                    break
                                size += len(block)
                                if size > files[name]['bytes']:
                                    raise ValueError('file exceeds expected size')
                                digest.update(block); output.write(block)
                            output.flush()
                        if size != files[name]['bytes'] or digest.hexdigest() != files[name]['sha256']:
                            raise ValueError('file digest mismatch')
                        # Never preserve suid, sgid, owner, or group/world access.
                        os.fchmod(out_fd, 0o700 if members[name][2] & 0o111 else 0o600)
                    finally:
                        os.close(out_fd)
                finally:
                    os.close(parent_fd)
                copied.add(name)
        if copied != set(files):
            raise ValueError('archive changed or files missing')
    finally:
        if dest_fd is not None:
            os.close(dest_fd)
        os.close(root_fd)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', help='historical tar.gz')
    parser.add_argument('--sha256', required=True, help='reviewed complete-archive SHA-256')
    parser.add_argument('--candidate', help='optional external candidate.json; must match embedded bytes')
    parser.add_argument('--destination', required=True, help='new direct child of output/u40-memory')
    args = parser.parse_args()
    if not sys.platform.startswith('linux'):
        parser.error('Linux only: dirfd and no-follow enforcement are required')
    if not re.fullmatch(r'[0-9a-f]{64}', args.sha256):
        parser.error('sha256 must be lowercase hexadecimal')
    external = None
    if args.candidate:
        with open(args.candidate, 'rb') as f:
            external = f.read(MAX_MANIFEST + 1)
        if len(external) > MAX_MANIFEST:
            raise ValueError('external candidate too large')
    root = Path(os.path.abspath(__file__)).parents[2] / 'output' / 'u40-memory'
    fd = os.open(args.archive, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    with os.fdopen(fd, 'rb') as archive:
        before = os.fstat(archive.fileno())
        if not stat.S_ISREG(before.st_mode) or digest_file(archive) != args.sha256:
            raise ValueError('archive is not a regular file or SHA-256 differs')
        files, members, total = inspect_archive(archive, external)
        if identity(os.fstat(archive.fileno())) != identity(before):
            raise ValueError('archive changed after verification')
        extract_checked(archive, root, args.destination, files, members)
        after = os.fstat(archive.fileno())
        if identity(before) != identity(after):
            raise ValueError('archive changed during extraction')
    print(json.dumps({'destination': str(root / args.destination), 'files': len(files), 'bytes': total}))


if __name__ == '__main__':
    main()
