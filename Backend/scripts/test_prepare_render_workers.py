import importlib.util
import io
import os
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('worker_build', Path(__file__).with_name('prepare_render_workers.py'))
build = importlib.util.module_from_spec(spec)
spec.loader.exec_module(build)


class WorkerBuildTests(unittest.TestCase):
    def test_local_build_reads_sibling_scheduler_sources_and_skips_private_runtime_files(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            scheduler = root / 'Schedular'
            for part in build.SOURCE_PARTS:
                package = scheduler / part
                package.mkdir(parents=True)
                (package / 'source.py').write_text('# fixture')
                (package / '.env').write_text('PRIVATE=test-only')
                (package / 'output').mkdir()
                (package / 'output/private.json').write_text('{}')
            for part in build.SOURCE_FILES:
                source = scheduler / part
                source.parent.mkdir(parents=True, exist_ok=True)
                source.write_text('# fixture')
            destination = root / 'bundle'
            with patch.object(build, 'BACKEND', root / 'Backend'):
                build.prepare_sources(destination)
            for part in build.SOURCE_PARTS:
                self.assertTrue((destination / part / 'source.py').is_file())
                self.assertFalse((destination / part / '.env').exists())
                self.assertFalse((destination / part / 'output').exists())
            self.assertTrue(all((destination / part).is_file() for part in build.SOURCE_FILES))

    def test_source_filter_rejects_credentials_traversal_and_unrelated_files(self):
        for path in ['repo/Schedular/.env', 'repo/Schedular/ingestion/.env',
                     'repo/Schedular/ingestion/../../escape.py', 'repo/Backend/src/app.ts',
                     'repo/Schedular/ingestion/data/private.json', '/repo/Schedular/ingestion/a.py',
                     'repo/Schedular/SIF/output/private.json']:
            self.assertIsNone(build.source_destination(path))
        self.assertEqual(str(build.source_destination('repo/Schedular/ingestion/tigzig/worker.py')),
                         'ingestion/tigzig/worker.py')

    def test_archive_uses_exact_commit_and_copies_only_worker_sources(self):
        content = io.BytesIO()
        with tarfile.open(fileobj=content, mode='w:gz') as archive:
            for name in ['ingestion/requirements.lock.txt', 'factsheetDataIngestion/config.py', 'SIF/official_sources.json',
                         'database/migrate.py', 'scripts/run_server_job.py', 'scripts/refresh_official_benchmarks.py', 'requirements-scheduler.lock.txt', '.env']:
                data = b'# fixture'
                entry = tarfile.TarInfo('repo/Schedular/' + name)
                entry.size = len(data)
                archive.addfile(entry, io.BytesIO(data))
            link = tarfile.TarInfo('repo/Schedular/ingestion/bad.py')
            link.type = tarfile.SYMTYPE
            link.linkname = '/outside'
            archive.addfile(link)
        content.seek(0)
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            with patch.object(build, 'BACKEND', root / 'backend'), \
                 patch.dict(os.environ, {'RENDER_GIT_COMMIT': 'a' * 40}), \
                 patch.object(build.urllib.request, 'urlopen', return_value=content) as fetch:
                build.prepare_sources(root / 'bundle')
            self.assertTrue((root / 'bundle/scripts/run_server_job.py').is_file())
            self.assertFalse((root / 'bundle/.env').exists())
            self.assertFalse((root / 'bundle/ingestion/bad.py').exists())
            self.assertEqual(fetch.call_args.args[0], 'https://codeload.github.com/Shri1927/Backend/tar.gz/' + 'a' * 40)

    def test_native_environment_does_not_add_empty_library_or_invalid_ocr_paths(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, {'PATH': 'host-bin', 'LD_LIBRARY_PATH': ''}, clear=True):
            result = build.native_environment(Path(folder))
            self.assertFalse(result['LD_LIBRARY_PATH'].endswith(os.pathsep))
            self.assertNotIn('TESSDATA_PREFIX', result)
            data = Path(folder) / 'native/usr/share/tesseract-ocr/5/tessdata'
            data.mkdir(parents=True)
            (data / 'eng.traineddata').write_text('fixture')
            self.assertEqual(build.native_environment(Path(folder))['TESSDATA_PREFIX'], str(data))


if __name__ == '__main__':
    unittest.main()
