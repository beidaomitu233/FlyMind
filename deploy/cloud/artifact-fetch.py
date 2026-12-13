"""Restricted artifact data plane. No GitHub token, shell, proxy or redirects."""
import hashlib
import http.client
import ipaddress
import json
import os
import re
import socket
import ssl
import sys
import stat
import tempfile
import time
import urllib.parse
import zipfile

MAX_BYTES = 2_000_000_000
TAR = 'flymind-linux-x64.tar.gz'
HOSTS_FILE = '/etc/flymind/artifact-download.json'


def configured_hosts():
    if not stat.S_ISREG(os.lstat(HOSTS_FILE).st_mode):
        raise ValueError('Artifact host config must be a regular file')
    path = HOSTS_FILE
    while True:
        info = os.lstat(path)
        if stat.S_ISLNK(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o022:
            raise ValueError('Artifact host config ownership invalid')
        if path == '/':
            break
        path = os.path.dirname(path)
    with open(HOSTS_FILE, 'rb') as source:
        raw = source.read(8193)
    if len(raw) > 8192:
        raise ValueError('Artifact host config budget exceeded')
    value = json.loads(raw)
    if not isinstance(value, dict) or set(value) != {'schemaVersion', 'hosts'} or type(value['schemaVersion']) is not int or value['schemaVersion'] != 1 or not isinstance(value['hosts'], list) or not 1 <= len(value['hosts']) <= 8:
        raise ValueError('Artifact host config invalid')
    for host in value['hosts']:
        if not isinstance(host, str) or not re.fullmatch(r'productionresults[a-z0-9]+\.blob\.core\.windows\.net', host):
            raise ValueError('Artifact host config not an exact approved storage host')
    return frozenset(value['hosts'])


def validate_metadata(value, hosts, now=None):
    now = time.time() * 1000 if now is None else now
    if not isinstance(value, dict) or set(value) != {'schemaVersion', 'artifactId', 'url', 'zipSha256', 'zipBytes', 'tarBytes', 'issuedAt'} or type(value['schemaVersion']) is not int or value['schemaVersion'] != 1:
        raise ValueError('Artifact metadata invalid')
    for field in ('artifactId', 'zipBytes', 'tarBytes', 'issuedAt'):
        if type(value[field]) is not int or value[field] <= 0:
            raise ValueError('Artifact number invalid')
    if value['zipBytes'] > MAX_BYTES or value['tarBytes'] > MAX_BYTES or not -10000 <= now - value['issuedAt'] <= 60000 or not isinstance(value['zipSha256'], str) or not re.fullmatch(r'[a-f0-9]{64}', value['zipSha256']):
        raise ValueError('Artifact metadata budget/expiry invalid')
    url = value['url']
    if not isinstance(url, str) or not 1 <= len(url) <= 12000 or any(ord(c) < 33 or ord(c) > 126 for c in url):
        raise ValueError('Artifact URL invalid')
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != 'https' or parsed.hostname not in hosts or parsed.port not in (None, 443) or parsed.username or parsed.password or parsed.fragment or not parsed.path.startswith('/'):
        raise ValueError('Artifact origin forbidden')
    return parsed


def public_addresses(host):
    addresses = list(dict.fromkeys(item[4][0] for item in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)))
    if not addresses or any(not ipaddress.ip_address(address).is_global for address in addresses):
        raise ValueError('Artifact DNS returned a non-public address')
    return addresses


def pinned_open(parsed, offset=0):
    # Connect to the already validated IP; do not resolve again after validation.
    address = public_addresses(parsed.hostname)[0]
    connection = http.client.HTTPSConnection(parsed.hostname, 443, timeout=20, context=ssl.create_default_context())
    raw = socket.create_connection((address, 443), timeout=20)
    try:
        connection.sock = connection._context.wrap_socket(raw, server_hostname=parsed.hostname)
        headers = {'Host': parsed.hostname, 'Accept-Encoding': 'identity'}
        if offset:
            headers['Range'] = 'bytes=' + str(offset) + '-'
        connection.request('GET', parsed.path + ('?' + parsed.query if parsed.query else ''), headers=headers)
        response = connection.getresponse()
        return connection, response
    except Exception:
        raw.close()
        connection.close()
        raise


class ArtifactFetchError(ValueError):
    """Only a fixed, non-capability-bearing code may cross the SSH boundary."""
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def progress(phase, size, total, code=None):
    value = {'phase': phase, 'bytes': size, 'total': total}
    if code is not None:
        value['code'] = code
    print(json.dumps(value, separators=(',', ':')), file=sys.stderr, flush=True)


def regular_private(fd):
    info = os.fstat(fd)
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or (os.name == 'posix' and (info.st_mode & 0o077 or info.st_uid != os.geteuid())):
        raise ArtifactFetchError('ARTIFACT_CACHE_UNSAFE')
    return info


def copy_archive(metadata, zip_path, parsed, opener=pinned_open, target_fd=None):
    # The production cache supplies an already validated descriptor. The path
    # form is retained for isolated data-plane tests; never follow a symlink.
    own = target_fd is None
    fd = target_fd
    connection = None
    size = 0
    deadline = time.monotonic() + 600
    try:
        if own:
            if os.path.lexists(zip_path) and stat.S_ISLNK(os.lstat(zip_path).st_mode):
                raise ArtifactFetchError('ARTIFACT_CACHE_UNSAFE')
            fd = os.open(zip_path, os.O_RDWR | os.O_CREAT | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_BINARY', 0) | getattr(os, 'O_NONBLOCK', 0), 0o600)
        info = regular_private(fd)
        size = info.st_size
        if size > metadata['zipBytes']:
            raise ArtifactFetchError('ARTIFACT_CACHE_SIZE')
        digest = hashlib.sha256()
        os.lseek(fd, 0, os.SEEK_SET)
        while True:
            block = os.read(fd, 1024 * 1024)
            if not block:
                break
            digest.update(block)
            if time.monotonic() > deadline:
                raise ArtifactFetchError('ARTIFACT_DOWNLOAD_TIMEOUT')
        progress('resume' if size else 'download', size, metadata['zipBytes'])
        # A fully cached ZIP is never trusted by length alone. No HTTP 416 is
        # necessary: verify every byte locally before considering it complete.
        if size == metadata['zipBytes']:
            if digest.hexdigest() != metadata['zipSha256']:
                raise ArtifactFetchError('ARTIFACT_ZIP_DIGEST')
            progress('zip-verified', size, metadata['zipBytes'])
            return
        connection, response = opener(parsed, size) if size else opener(parsed)
        if time.monotonic() > deadline:
            raise ArtifactFetchError('ARTIFACT_DOWNLOAD_TIMEOUT')
        if response.getheader('Content-Encoding', 'identity').lower() != 'identity' or response.getheader('Transfer-Encoding') is not None:
            raise ArtifactFetchError('ARTIFACT_ENCODING_REFUSED')
        if response.status != (206 if size else 200):
            raise ArtifactFetchError('ARTIFACT_RANGE_REFUSED' if size else 'ARTIFACT_STATUS_REFUSED')
        if response.getheader('Content-Length') != str(metadata['zipBytes'] - size):
            raise ArtifactFetchError('ARTIFACT_LENGTH_MISMATCH')
        content_range = response.getheader('Content-Range')
        if size and content_range != 'bytes ' + str(size) + '-' + str(metadata['zipBytes'] - 1) + '/' + str(metadata['zipBytes']):
            raise ArtifactFetchError('ARTIFACT_RANGE_MISMATCH')
        if not size and content_range is not None:
            raise ArtifactFetchError('ARTIFACT_RANGE_MISMATCH')
        os.lseek(fd, size, os.SEEK_SET)
        last_report = time.monotonic()
        read = getattr(response, 'read1', response.read)
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise ArtifactFetchError('ARTIFACT_DOWNLOAD_TIMEOUT')
            if getattr(connection, 'sock', None) is not None:
                connection.sock.settimeout(min(20, remaining))
            block = read(64 * 1024)
            if not block:
                break
            if size + len(block) > metadata['zipBytes']:
                raise ArtifactFetchError('ARTIFACT_LENGTH_MISMATCH')
            view = memoryview(block)
            while view:
                written = os.write(fd, view)
                if written <= 0:
                    raise ArtifactFetchError('ARTIFACT_CACHE_WRITE')
                digest.update(view[:written])
                size += written
                view = view[written:]
            if time.monotonic() - last_report >= 30:
                progress('download', size, metadata['zipBytes'])
                last_report = time.monotonic()
        if size != metadata['zipBytes']:
            raise ArtifactFetchError('ARTIFACT_DOWNLOAD_INCOMPLETE')
        if digest.hexdigest() != metadata['zipSha256']:
            raise ArtifactFetchError('ARTIFACT_ZIP_DIGEST')
        progress('zip-verified', size, metadata['zipBytes'])
    except ArtifactFetchError as error:
        progress('stopped', size, metadata['zipBytes'], error.code)
        raise
    except Exception:
        # Keep only received private bytes. Never stringify network exceptions
        # (signed URL, proxy or response text can contain bearer capabilities).
        progress('stopped', size, metadata['zipBytes'], 'ARTIFACT_DOWNLOAD_INTERRUPTED')
        raise ArtifactFetchError('ARTIFACT_DOWNLOAD_INTERRUPTED') from None
    finally:
        if connection is not None:
            connection.close()
        if fd is not None:
            try:
                os.fsync(fd)
            finally:
                if own:
                    os.close(fd)


def cache_identity(metadata, release, expected):
    identity = {key: metadata[key] for key in ('artifactId', 'zipSha256', 'zipBytes', 'tarBytes')}
    identity.update(releaseId=release, tarSha256=expected)
    return metadata['zipSha256'] + '-' + hashlib.sha256(json.dumps(identity, sort_keys=True, separators=(',', ':')).encode('ascii')).hexdigest() + '.partial'


class PartialCache:
    """Single bounded slot; one persistent flock inode serializes fetchers.

    Only received ZIP bytes persist. Signed URLs and headers never touch disk.
    The parent is the existing restricted deploy-user incoming directory.
    """
    def __init__(self, incoming_fd, name):
        self.parent = incoming_fd
        self.name = name
        self.directory = self.lock = self.fd = None

    def __enter__(self):
        if os.name != 'posix' or not hasattr(os, 'O_NOFOLLOW'):
            raise ArtifactFetchError('ARTIFACT_CACHE_PLATFORM')
        import fcntl
        try:
            try:
                os.mkdir('.artifact-partials', mode=0o700, dir_fd=self.parent)
                os.fsync(self.parent)
            except FileExistsError:
                pass
            self.directory = os.open('.artifact-partials', os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=self.parent)
            directory = os.fstat(self.directory)
            if directory.st_uid != os.geteuid() or directory.st_mode & 0o077:
                raise ArtifactFetchError('ARTIFACT_CACHE_UNSAFE')
            self.lock = os.open('.lock', os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600, dir_fd=self.directory)
            regular_private(self.lock)
            try:
                fcntl.flock(self.lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise ArtifactFetchError('ARTIFACT_CACHE_BUSY') from None
            # Validate the entire tiny cache before deleting anything. Unknown
            # entries/symlinks are errors; never recursively clean a foreign path.
            entries = []
            names = os.listdir(self.directory)
            if len(names) > 2:
                raise ArtifactFetchError('ARTIFACT_CACHE_UNSAFE')
            for name in names:
                if name == '.lock':
                    continue
                if not re.fullmatch(r'[a-f0-9]{64}-[a-f0-9]{64}\.partial', name):
                    raise ArtifactFetchError('ARTIFACT_CACHE_UNSAFE')
                fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=self.directory)
                try:
                    info = regular_private(fd)
                    if info.st_size > MAX_BYTES:
                        raise ArtifactFetchError('ARTIFACT_CACHE_SIZE')
                    entries.append(name)
                finally:
                    os.close(fd)
            # At most one candidate/2GB is retained, including across failures.
            for name in entries:
                if name != self.name:
                    os.unlink(name, dir_fd=self.directory)
            self.fd = os.open(self.name, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600, dir_fd=self.directory)
            regular_private(self.fd)
            os.fsync(self.directory)
            self.verify_entry()
            return self
        except Exception as error:
            self.__exit__(None, None, None)
            if isinstance(error, ArtifactFetchError):
                raise
            raise ArtifactFetchError('ARTIFACT_CACHE_UNSAFE') from None

    def verify_entry(self):
        directory = os.fstat(self.directory)
        named_directory = os.stat('.artifact-partials', dir_fd=self.parent, follow_symlinks=False)
        lock = regular_private(self.lock)
        named_lock = os.stat('.lock', dir_fd=self.directory, follow_symlinks=False)
        if (directory.st_dev, directory.st_ino) != (named_directory.st_dev, named_directory.st_ino) or (lock.st_dev, lock.st_ino) != (named_lock.st_dev, named_lock.st_ino):
            raise ArtifactFetchError('ARTIFACT_CACHE_UNSAFE')
        entry = os.stat(self.name, dir_fd=self.directory, follow_symlinks=False)
        actual = regular_private(self.fd)
        if (entry.st_dev, entry.st_ino) != (actual.st_dev, actual.st_ino):
            raise ArtifactFetchError('ARTIFACT_CACHE_UNSAFE')

    def discard(self):
        self.verify_entry()
        os.unlink(self.name, dir_fd=self.directory)
        os.fsync(self.directory)

    def __exit__(self, *_):
        for key in ('fd', 'lock', 'directory'):
            fd = getattr(self, key)
            if fd is not None:
                os.close(fd)
                setattr(self, key, None)


def extract_tar(zip_path, tar_path, metadata, expected):
    with zipfile.ZipFile(zip_path) as archive:
        members = archive.infolist()
        if len(members) != 2 or {item.filename for item in members} != {TAR, TAR + '.sha256'}:
            raise ValueError('Artifact ZIP members invalid')
        for item in members:
            mode = item.external_attr >> 16
            if item.is_dir() or item.flag_bits & 1 or item.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED) or stat.S_ISLNK(mode) or stat.S_IFMT(mode) not in (0, stat.S_IFREG) or item.file_size < 1 or item.file_size > MAX_BYTES:
                raise ValueError('Artifact ZIP member type/size invalid')
        sidecar = archive.getinfo(TAR + '.sha256')
        if sidecar.file_size > 256:
            raise ValueError('Artifact digest sidecar budget exceeded')
        with archive.open(sidecar) as source:
            line = source.read(257).decode('ascii').strip()
        if not re.fullmatch(expected + r'\s+\*?' + re.escape(TAR), line):
            raise ValueError('Artifact tar sidecar mismatch')
        member = archive.getinfo(TAR)
        if member.file_size != metadata['tarBytes']:
            raise ValueError('Artifact tar size mismatch')
        digest = hashlib.sha256()
        size = 0
        deadline = time.monotonic() + 600
        with archive.open(member) as source, open(tar_path, 'xb') as target:
            os.chmod(tar_path, 0o600)
            for block in iter(lambda: source.read(1024 * 1024), b''):
                size += len(block)
                if size > metadata['tarBytes'] or time.monotonic() > deadline:
                    raise ValueError('Artifact inflated size exceeded')
                digest.update(block)
                target.write(block)
            target.flush()
            os.fsync(target.fileno())
        if size != metadata['tarBytes'] or digest.hexdigest() != expected:
            raise ValueError('Artifact tar digest mismatch')


def _fetch_artifact(release, expected, metadata, incoming, existing_matches, hosts=None, opener=None):
    # Tests may inject a local fake data plane. Production entry never supplies
    # these arguments: it always loads root-owned hosts and uses pinned TLS.
    parsed = validate_metadata(metadata, configured_hosts() if hosts is None else hosts)
    directory = os.open(incoming, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        if existing_matches(directory, release + '.tar.gz', expected):
            return {'uploaded': True, 'reused': True, 'releaseId': release, 'sha256': expected}
        with PartialCache(directory, cache_identity(metadata, release, expected)) as cached:
            try:
                copy_archive(metadata, None, parsed, pinned_open if opener is None else opener, target_fd=cached.fd)
            except ArtifactFetchError as error:
                if error.code in ('ARTIFACT_ZIP_DIGEST', 'ARTIFACT_CACHE_SIZE', 'ARTIFACT_LENGTH_MISMATCH'):
                    cached.discard()
                raise
            cached.verify_entry()
            # Reading through the pinned descriptor avoids a path reopen race.
            with os.fdopen(os.dup(cached.fd), 'rb') as zipped:
                zipped.seek(0)
                with tempfile.TemporaryDirectory(prefix='.artifact-', dir=incoming) as temporary:
                    os.chmod(temporary, 0o700)
                    tar = os.path.join(temporary, 'archive.tar.gz')
                    extract_tar(zipped, tar, metadata, expected)
                    try:
                        os.link(tar, release + '.tar.gz', dst_dir_fd=directory, follow_symlinks=False)
                    except FileExistsError:
                        if not existing_matches(directory, release + '.tar.gz', expected):
                            raise ArtifactFetchError('ARTIFACT_EXISTING_MISMATCH')
                    os.fsync(directory)
            cached.discard()
            return {'uploaded': True, 'releaseId': release, 'artifactId': metadata['artifactId'], 'bytes': metadata['tarBytes'], 'sha256': expected}

    finally:
        os.close(directory)


def fetch_artifact(release, expected, metadata, incoming, existing_matches, hosts=None, opener=None):
    try:
        return _fetch_artifact(release, expected, metadata, incoming, existing_matches, hosts, opener)
    except Exception as error:
        code = error.code if isinstance(error, ArtifactFetchError) else 'ARTIFACT_FETCH_REFUSED'
        total = metadata.get('zipBytes', 0) if isinstance(metadata, dict) else 0
        progress('refused', 0, total if type(total) is int and 0 < total <= MAX_BYTES else 0, code)
        raise ArtifactFetchError(code) from None
