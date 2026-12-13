import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import tarfile
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('offline_extract', Path(__file__).with_name('extract_offline_linux.py'))
subject = importlib.util.module_from_spec(spec)
spec.loader.exec_module(subject)
BROWSER = subject.PREFIXES[0] + 'chrome-headless-shell-linux64/chrome-headless-shell'
MODULE = subject.PREFIXES[1] + 'example/index.js'
LINK = subject.PREFIXES[1] + '.bin/example'


def fixture(extra=(), corrupt_digest=False, duplicate_manifest=False):
    items = [(BROWSER, b'fake elf', 0o4755), (MODULE, b'example', 0o644)]
    entries = [{'path': name, 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()} for name, data, _ in items]
    if corrupt_digest:
        entries[0]['sha256'] = '0' * 64
    entries.append({'path': LINK, 'type': 'symlink', 'target': '../example/index.js'})
    if duplicate_manifest:
        entries.append(entries[0])
    manifest = json.dumps({'schemaVersion': 1, 'files': entries}).encode()
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode='w:gz') as archive:
        for name, data, mode in items:
            info = tarfile.TarInfo('./' + name); info.size = len(data); info.mode = mode
            archive.addfile(info, io.BytesIO(data))
        link = tarfile.TarInfo('./' + LINK); link.type = tarfile.SYMTYPE; link.linkname = '../example/index.js'
        archive.addfile(link)
        for name, data, kind in extra:
            info = tarfile.TarInfo(name); info.type = kind
            if kind == tarfile.REGTYPE:
                info.size = len(data); archive.addfile(info, io.BytesIO(data))
            else:
                info.linkname = data.decode(); archive.addfile(info)
        info = tarfile.TarInfo('./candidate.json'); info.size = len(manifest)
        archive.addfile(info, io.BytesIO(manifest))
    buffer.seek(0)
    return buffer, manifest


class ValidationTests(unittest.TestCase):
    def test_historical_manifest_shape_and_link(self):
        archive, manifest = fixture()
        files, members, total = subject.inspect_archive(archive, manifest)
        self.assertEqual(set(files), {BROWSER, MODULE})
        self.assertEqual(total, len(b'fake elfexample'))
        self.assertEqual(members[LINK][0], 'symlink')
        with self.assertRaisesRegex(ValueError, 'external candidate'):
            subject.inspect_archive(archive, b'{}')

    def test_reject_traversal_duplicate_and_unlisted(self):
        for extra in [
            [('../outside', b'x', tarfile.REGTYPE)],
            [('./' + BROWSER, b'x', tarfile.REGTYPE)],
            [('./' + subject.PREFIXES[1] + 'unlisted', b'x', tarfile.REGTYPE)],
            [('./' + subject.PREFIXES[1] + 'hard', b'../example/index.js', tarfile.LNKTYPE)],
        ]:
            with self.subTest(extra=extra), self.assertRaises(ValueError):
                subject.inspect_archive(fixture(extra=extra)[0])
        with self.assertRaisesRegex(ValueError, 'duplicate candidate'):
            subject.inspect_archive(fixture(duplicate_manifest=True)[0])

    def test_path_rules(self):
        for value in ['/abs', '../outside', 'a/../b', 'a//b', 'a\\b', 'C:/x', 'a/./b']:
            with self.subTest(value=value), self.assertRaises(ValueError):
                subject.normalize(value)
        self.assertEqual(subject.normalize('./a/b/'), 'a/b')


@unittest.skipUnless(sys.platform.startswith('linux'), 'requires Linux dirfd and no-follow')
class ExtractionTests(unittest.TestCase):
    def test_small_archive_and_no_overwrite_or_links(self):
        archive, manifest = fixture(); files, members, _ = subject.inspect_archive(archive, manifest)
        with tempfile.TemporaryDirectory(prefix='flymind-extract-test-') as tmp:
            root = Path(tmp)
            subject.extract_checked(archive, root, 'new', files, members)
            self.assertEqual((root / 'new' / BROWSER).read_bytes(), b'fake elf')
            self.assertEqual((root / 'new' / MODULE).read_bytes(), b'example')
            self.assertFalse((root / 'new' / LINK).exists())
            self.assertEqual((root / 'new' / BROWSER).stat().st_mode & 0o7777, 0o700)
            with self.assertRaises(FileExistsError):
                subject.extract_checked(archive, root, 'new', files, members)
            self.assertEqual((root / 'new' / MODULE).read_bytes(), b'example')

    def test_digest_failure_keeps_own_partial_without_touching_existing_file(self):
        archive, manifest = fixture(corrupt_digest=True); files, members, _ = subject.inspect_archive(archive, manifest)
        with tempfile.TemporaryDirectory(prefix='flymind-extract-test-') as tmp:
            root = Path(tmp); sentinel = root / 'untouched'; sentinel.write_bytes(b'keep')
            with self.assertRaisesRegex(ValueError, 'digest mismatch'):
                subject.extract_checked(archive, root, 'partial', files, members)
            self.assertTrue((root / 'partial').is_dir()); self.assertEqual(sentinel.read_bytes(), b'keep')

    def test_root_symlink_and_destination_escape_rejected(self):
        archive, manifest = fixture(); files, members, _ = subject.inspect_archive(archive, manifest)
        with tempfile.TemporaryDirectory(prefix='flymind-extract-test-') as tmp:
            root = Path(tmp); (root / 'link').symlink_to(root, target_is_directory=True)
            with self.assertRaises(OSError):
                subject.extract_checked(archive, root / 'link', 'new', files, members)
            with self.assertRaises(ValueError):
                subject.extract_checked(archive, root, '../escape', files, members)


if __name__ == '__main__':
    unittest.main()
