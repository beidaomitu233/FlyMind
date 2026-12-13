import hashlib
from contextlib import redirect_stderr
import http.client
import http.server
import importlib.util
import io
import json
import os
from pathlib import Path
import socket
import stat
import tempfile
import threading
import time
import unittest
from unittest.mock import patch
import zipfile

spec = importlib.util.spec_from_file_location('artifact_fetch', Path(__file__).resolve().parents[1] / 'deploy/cloud/artifact-fetch.py')
a = importlib.util.module_from_spec(spec)
spec.loader.exec_module(a)
HOST = 'productionresultssa6.blob.core.windows.net'
TAR_BYTES = b'fixture tar bytes, not a production candidate'
SHA = hashlib.sha256(TAR_BYTES).hexdigest()

def zipped(extra=None):
    output = io.BytesIO()
    with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(a.TAR, TAR_BYTES)
        archive.writestr(a.TAR + '.sha256', SHA + '  ' + a.TAR + '\n')
        if extra is not None:
            archive.writestr(extra, b'unexpected')
    return output.getvalue()

def metadata(body=None):
    body = zipped() if body is None else body
    return dict(schemaVersion=1, artifactId=7, url='https://' + HOST + '/fixture.zip?not-a-secret', zipSha256=hashlib.sha256(body).hexdigest(), zipBytes=len(body), tarBytes=len(TAR_BYTES), issuedAt=int(time.time() * 1000))

class ArtifactTests(unittest.TestCase):
    def test_metadata_origins_budgets_expiry_and_exact_host(self):
        good = metadata()
        self.assertEqual(a.validate_metadata(good, {HOST}).hostname, HOST)
        for change in [dict(url='http://' + HOST + '/x'), dict(url='https://localhost/x'), dict(url='https://127.0.0.1/x'), dict(url='https://' + HOST + '.evil.test/x'), dict(url='https://u:p@' + HOST + '/x'), dict(url='https://' + HOST + ':444/x'), dict(url='https://' + HOST + '/x#f'), dict(zipBytes=True), dict(zipBytes=a.MAX_BYTES + 1), dict(issuedAt=1), dict(zipSha256=42), dict(hosts=[HOST])]:
            with self.subTest(change=list(change)):
                with self.assertRaises(ValueError):
                    a.validate_metadata({**good, **change}, {HOST})
        with self.assertRaises(ValueError):
            a.validate_metadata(good, {'another.blob.core.windows.net'})

    def test_dns_rejects_private_and_mixed_resolution(self):
        for addresses in [['127.0.0.1'], ['8.8.8.8', '10.0.0.1'], ['::1']]:
            with patch.object(socket, 'getaddrinfo', return_value=[(socket.AF_INET, socket.SOCK_STREAM, 6, '', (ip, 443)) for ip in addresses]):
                with self.assertRaises(ValueError):
                    a.public_addresses(HOST)
        with patch.object(socket, 'getaddrinfo', return_value=[(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('8.8.8.8', 443))]):
            self.assertEqual(a.public_addresses(HOST), ['8.8.8.8'])

    def test_local_fake_http_only_via_injected_opener_and_digest_chain(self):
        body = zipped()
        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass
            def do_GET(self):
                self.send_response(302 if self.path == '/redirect' else 200)
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)
        server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        def opener(parsed):
            connection = http.client.HTTPConnection('127.0.0.1', server.server_port, timeout=2)
            connection.request('GET', parsed.path)
            return connection, connection.getresponse()
        try:
            with tempfile.TemporaryDirectory(prefix='flymind-artifact-test-') as directory:
                dest = Path(directory)
                m = metadata(body)
                parsed = a.validate_metadata(m, {HOST})
                a.copy_archive(m, dest / 'ok.zip', parsed, opener)
                a.extract_tar(dest / 'ok.zip', dest / 'ok.tar', m, SHA)
                self.assertEqual((dest / 'ok.tar').read_bytes(), TAR_BYTES)
                with self.assertRaises(ValueError):
                    a.copy_archive({**m, 'zipSha256': '0' * 64}, dest / 'bad.zip', parsed, opener)
                with self.assertRaises(ValueError):
                    a.copy_archive(m, dest / 'redirect.zip', a.validate_metadata({**m, 'url': 'https://' + HOST + '/redirect'}, {HOST}), opener)
                with self.assertRaises(ValueError):
                    a.extract_tar(dest / 'ok.zip', dest / 'bad.tar', m, '0' * 64)
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)

    def test_zip_member_and_sidecar_budgets_no_extraction_of_arbitrary_paths(self):
        with tempfile.TemporaryDirectory(prefix='flymind-artifact-test-') as directory:
            dest = Path(directory)
            for index, extra in enumerate(['../escape', 'arbitrary.txt', a.TAR]):
                payload = zipped(extra)
                path = dest / (str(index) + '.zip')
                path.write_bytes(payload)
                with self.assertRaises(ValueError):
                    a.extract_tar(path, dest / ('out' + str(index)), metadata(payload), SHA)
                self.assertFalse((dest / ('out' + str(index))).exists())
            payload = io.BytesIO()
            with zipfile.ZipFile(payload, 'w') as archive:
                member = zipfile.ZipInfo(a.TAR)
                member.create_system = 3
                member.external_attr = (stat.S_IFLNK | 0o777) << 16
                archive.writestr(member, b'/etc/passwd')
                archive.writestr(a.TAR + '.sha256', SHA + '  ' + a.TAR)
            path = dest / 'link.zip'
            path.write_bytes(payload.getvalue())
            with self.assertRaises(ValueError):
                a.extract_tar(path, dest / 'link.tar', metadata(payload.getvalue()), SHA)
            self.assertFalse((dest / 'link.tar').exists())

class FakeConnection:
    sock = None
    def close(self):
        pass


class FakeResponse(io.BytesIO):
    def __init__(self, body, status, headers):
        super().__init__(body)
        self.status = status
        self.headers = headers
    def getheader(self, name, default=None):
        return self.headers.get(name, default)


class ResumeTests(unittest.TestCase):
    def test_local_http_interruption_then_exact_range_and_complete_zip_tar_hash(self):
        body = zipped()
        split = len(body) // 2
        seen = []
        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass
            def do_GET(self):
                header = self.headers.get('Range')
                seen.append(header)
                offset = split if header else 0
                self.send_response(206 if header else 200)
                self.send_header('Content-Length', str(len(body) - offset))
                if header:
                    self.send_header('Content-Range', 'bytes %d-%d/%d' % (split, len(body) - 1, len(body)))
                self.end_headers()
                self.wfile.write(body[split:] if header else body[:split])
                self.wfile.flush()
                self.close_connection = True
        server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        def opener(parsed, offset=0):
            connection = http.client.HTTPConnection('127.0.0.1', server.server_port, timeout=2)
            connection.request('GET', '/fixture', headers={'Range': 'bytes=%d-' % offset} if offset else {})
            return connection, connection.getresponse()
        try:
            with tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / 'partial.zip'
                m = metadata(body)
                with self.assertRaisesRegex(a.ArtifactFetchError, 'ARTIFACT_DOWNLOAD_INCOMPLETE'):
                    a.copy_archive(m, path, a.validate_metadata(m, {HOST}), opener)
                self.assertEqual(path.read_bytes(), body[:split])
                a.copy_archive(m, path, a.validate_metadata(m, {HOST}), opener)
                self.assertEqual(seen, [None, 'bytes=%d-' % split])
                self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), m['zipSha256'])
                a.extract_tar(path, Path(directory) / 'complete.tar', m, SHA)
                self.assertEqual((Path(directory) / 'complete.tar').read_bytes(), TAR_BYTES)
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)

    def test_resume_rejects_200_redirect_wrong_range_encoding_length_and_bytes(self):
        body = zipped()
        split = len(body) // 2
        m = metadata(body)
        good = {'Content-Length': str(len(body) - split), 'Content-Range': 'bytes %d-%d/%d' % (split, len(body) - 1, len(body))}
        cases = [(200, good, body[split:], 'ARTIFACT_RANGE_REFUSED'),
                 (303, good, body[split:], 'ARTIFACT_RANGE_REFUSED'),
                 (206, {**good, 'Content-Range': 'bytes 0-1/2'}, body[split:], 'ARTIFACT_RANGE_MISMATCH'),
                 (206, {**good, 'Content-Length': '1'}, body[split:], 'ARTIFACT_LENGTH_MISMATCH'),
                 (206, {**good, 'Content-Encoding': 'gzip'}, body[split:], 'ARTIFACT_ENCODING_REFUSED'),
                 (206, good, b'x' * (len(body) - split), 'ARTIFACT_ZIP_DIGEST'),
                 (206, good, body[split:] + b'extra', 'ARTIFACT_LENGTH_MISMATCH')]
        with tempfile.TemporaryDirectory() as directory:
            for index, (status, headers, payload, code) in enumerate(cases):
                path = Path(directory) / ('case%d.zip' % index)
                path.write_bytes(body[:split])
                os.chmod(path, 0o600)
                def opener(parsed, offset=0):
                    self.assertEqual(offset, split)
                    return FakeConnection(), FakeResponse(payload, status, headers)
                with self.subTest(code=code), self.assertRaisesRegex(a.ArtifactFetchError, code):
                    a.copy_archive(m, path, a.validate_metadata(m, {HOST}), opener)
                if code not in ('ARTIFACT_ZIP_DIGEST',):
                    self.assertEqual(path.read_bytes(), body[:split])

    def test_full_cache_requires_whole_sha_without_network_and_deadline_is_fixed(self):
        body = zipped()
        m = metadata(body)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'full.zip'
            path.write_bytes(body)
            os.chmod(path, 0o600)
            def no_network(*args):
                self.fail('complete local cache must be validated before any network request')
            a.copy_archive(m, path, a.validate_metadata(m, {HOST}), no_network)
            path.write_bytes(b'x' * len(body))
            with self.assertRaisesRegex(a.ArtifactFetchError, 'ARTIFACT_ZIP_DIGEST'):
                a.copy_archive(m, path, a.validate_metadata(m, {HOST}), no_network)
            path.write_bytes(b'')
            def opener(*args):
                return FakeConnection(), FakeResponse(body, 200, {'Content-Length': str(len(body))})
            with patch.object(a.time, 'monotonic', side_effect=[0, 601]), self.assertRaisesRegex(a.ArtifactFetchError, 'ARTIFACT_DOWNLOAD_TIMEOUT'):
                a.copy_archive(m, path, a.validate_metadata(m, {HOST}), opener)
            self.assertEqual(path.read_bytes(), b'')

    def test_progress_and_errors_never_serialize_signed_url_or_original_exception(self):
        m = metadata()
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'partial.zip'
            output = io.StringIO()
            def interrupted(*args):
                raise RuntimeError(m['url'] + ' token=secret-fixture')
            with redirect_stderr(output), self.assertRaisesRegex(a.ArtifactFetchError, '^ARTIFACT_DOWNLOAD_INTERRUPTED$'):
                a.copy_archive(m, path, a.validate_metadata(m, {HOST}), interrupted)
            self.assertNotIn(m['url'], output.getvalue())
            self.assertNotIn('secret-fixture', output.getvalue())
            for line in output.getvalue().splitlines():
                value = json.loads(line)
                self.assertTrue(set(value) <= {'phase', 'bytes', 'total', 'code'})
                self.assertIs(type(value['bytes']), int)
                self.assertIs(type(value['total']), int)

    @unittest.skipUnless(os.name == 'posix', 'Real POSIX ownership/O_NOFOLLOW/flock requires Linux; not simulated on Windows')
    def test_private_persistent_cache_resume_cleanup_tamper_and_flock(self):
        body = zipped()
        m = metadata(body)
        split = len(body) // 2
        calls = []
        def partial(parsed, offset=0):
            calls.append(offset)
            return FakeConnection(), FakeResponse(body[:split], 200, {'Content-Length': str(len(body))})
        def remainder(parsed, offset=0):
            calls.append(offset)
            return FakeConnection(), FakeResponse(body[offset:], 206, {'Content-Length': str(len(body)-offset), 'Content-Range': 'bytes %d-%d/%d' % (offset, len(body)-1, len(body))})
        with tempfile.TemporaryDirectory() as directory:
            existing = lambda fd, name, expected: False
            with self.assertRaises(a.ArtifactFetchError):
                a.fetch_artifact('run-1-1', SHA, m, directory, existing, {HOST}, partial)
            self.assertFalse((Path(directory) / 'run-1-1.tar.gz').exists())
            cache = Path(directory) / '.artifact-partials'
            name = a.cache_identity(m, 'run-1-1', SHA)
            self.assertEqual((cache / name).read_bytes(), body[:split])
            self.assertNotIn(m['url'].encode(), (cache / name).read_bytes())
            directory_fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
            try:
                with a.PartialCache(directory_fd, name):
                    with self.assertRaisesRegex(a.ArtifactFetchError, 'ARTIFACT_CACHE_BUSY'):
                        with a.PartialCache(directory_fd, name):
                            self.fail('lock must exclude a second fetcher')
            finally:
                os.close(directory_fd)
            result = a.fetch_artifact('run-1-1', SHA, {**m, 'url': m['url'] + '-renewed'}, directory, existing, {HOST}, remainder)
            self.assertTrue(result['uploaded'])
            self.assertEqual(calls, [0, split])
            self.assertEqual((Path(directory) / 'run-1-1.tar.gz').read_bytes(), TAR_BYTES)
            self.assertFalse((cache / name).exists())
            self.assertEqual([p.name for p in cache.iterdir()], ['.lock'])
            (cache / name).write_bytes(b'x' * len(body))
            os.chmod(cache / name, 0o600)
            with self.assertRaisesRegex(a.ArtifactFetchError, 'ARTIFACT_ZIP_DIGEST'):
                a.fetch_artifact('run-1-1', SHA, m, directory, existing, {HOST}, remainder)
            self.assertFalse((cache / name).exists(), 'bad whole hash must discard poisoned cache')

    @unittest.skipUnless(os.name == 'posix', 'Actual POSIX nofollow/ownership checks, never mocked as Windows evidence')
    def test_cache_symlink_private_mode_identity_and_bounded_slot(self):
        m = metadata()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            elsewhere = root / 'foreign'
            elsewhere.mkdir()
            (root / '.artifact-partials').symlink_to(elsewhere, target_is_directory=True)
            with self.assertRaises((OSError, a.ArtifactFetchError)):
                a.fetch_artifact('run-1-1', SHA, m, directory, lambda *args: False, {HOST})
            self.assertEqual(list(elsewhere.iterdir()), [])
            (root / '.artifact-partials').unlink()
            cache = root / '.artifact-partials'
            cache.mkdir(mode=0o700)
            fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
            name = a.cache_identity(m, 'run-1-1', SHA)
            try:
                (cache / name).symlink_to(root / 'foreign-file')
                with self.assertRaises((OSError, a.ArtifactFetchError)):
                    with a.PartialCache(fd, name):
                        self.fail('symlink accepted')
                self.assertFalse((root / 'foreign-file').exists())
                (cache / name).unlink()
                (cache / name).write_bytes(b'old')
                os.chmod(cache / name, 0o600)
                other = a.cache_identity({**m, 'artifactId': m['artifactId'] + 1}, 'run-1-1', SHA)
                self.assertNotEqual(other, name)
                with a.PartialCache(fd, other) as fresh:
                    self.assertEqual(os.fstat(fresh.fd).st_size, 0)
                self.assertFalse((cache / name).exists(), 'different artifact identity cannot append old bytes')
                os.chmod(cache / other, 0o644)
                with self.assertRaisesRegex(a.ArtifactFetchError, 'ARTIFACT_CACHE_UNSAFE'):
                    with a.PartialCache(fd, other):
                        self.fail('public cache accepted')
                (cache / other).unlink()
                os.mkfifo(cache / name, mode=0o600)
                real_open = os.open
                def guarded_open(path, flags, *args, **kwargs):
                    # Fail before opening a FIFO if a future regression drops
                    # NONBLOCK; never let this test itself hang waiting on a writer.
                    if str(path) == name:
                        self.assertTrue(flags & os.O_NONBLOCK, 'unvalidated cache open must be nonblocking')
                    return real_open(path, flags, *args, **kwargs)
                with patch.object(a.os, 'open', side_effect=guarded_open):
                    with self.assertRaisesRegex(a.ArtifactFetchError, 'ARTIFACT_CACHE_UNSAFE'):
                        a.fetch_artifact('run-1-1', SHA, m, directory, lambda *args: False, {HOST})
                self.assertFalse((root / 'run-1-1.tar.gz').exists(), 'FIFO refusal must not publish an archive')
                self.assertTrue(stat.S_ISFIFO(os.lstat(cache / name).st_mode), 'refusal does not remove a foreign special file')
            finally:
                os.close(fd)


if __name__ == '__main__':
    unittest.main()
