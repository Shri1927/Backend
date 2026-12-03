"""Prepare Python/browser/OCR inside a native Render Node service, without root.

No database changes or credentials are needed by this build step. System packages
are downloaded through APT's signature/hash validation and extracted privately;
the host operating system and its package database are never modified.
"""
from pathlib import Path, PurePosixPath
import getpass
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request

BACKEND = Path(__file__).resolve().parents[1]
RUNTIME = BACKEND / '.render-workers'
SOURCE_PARTS = ('ingestion', 'factsheetDataIngestion', 'database', 'SIF')
SOURCE_FILES = ('scripts/run_server_job.py', 'scripts/refresh_official_benchmarks.py', 'requirements-scheduler.lock.txt')
SYSTEM_PACKAGES = (
    'libasound2', 'libatk-bridge2.0-0', 'libatk1.0-0', 'libatspi2.0-0',
    'libcairo2', 'libcups2', 'libdbus-1-3', 'libdrm2', 'libgbm1', 'libglib2.0-0',
    'libnspr4', 'libnss3', 'libpango-1.0-0', 'libx11-6', 'libxcb1',
    'libxcomposite1', 'libxdamage1', 'libxext6', 'libxfixes3', 'libxkbcommon0',
    'libxrandr2', 'tesseract-ocr', 'tesseract-ocr-eng', 'fonts-liberation',
)


def run(arguments, **kwargs):
    subprocess.run([str(value) for value in arguments], check=True, **kwargs)


def source_destination(name):
    """Map only scheduler source files from the exact deployment's archive."""
    parts = PurePosixPath(name).parts
    if len(parts) < 3 or '..' in parts or parts[1] != 'Schedular':
        return None
    relative = PurePosixPath(*parts[2:])
    if any(part.startswith('.') or part in ('data', 'logs', 'output', 'tmp', '__pycache__') for part in relative.parts):
        return None
    if relative.parts[0] in SOURCE_PARTS or str(relative) in SOURCE_FILES:
        return relative
    return None


def prepare_sources(destination):
    parent = BACKEND.parent / 'Schedular'
    if (all((parent / part).is_dir() for part in SOURCE_PARTS)
            and all((parent / part).is_file() for part in SOURCE_FILES)):
        for part in SOURCE_PARTS:
            shutil.copytree(parent / part, destination / part, dirs_exist_ok=True,
                            ignore=shutil.ignore_patterns('__pycache__', '*.pyc', '.env*', 'data', 'logs', 'output', 'tmp', '.git'))
        for part in SOURCE_FILES:
            (destination / part).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(parent / part, destination / part)
        return

    # Render can omit files outside a monorepo root directory. Retrieve only
    # the public repository's exact deployment commit, never a moving branch.
    commit = os.environ.get('RENDER_GIT_COMMIT', '')
    if not re.fullmatch(r'[0-9a-fA-F]{40}', commit):
        raise RuntimeError('Worker sources are outside the root directory and RENDER_GIT_COMMIT is missing')
    url = f'https://codeload.github.com/nothingg6655-dot/sif-vb/tar.gz/{commit}'
    with urllib.request.urlopen(url, timeout=120) as response, tempfile.TemporaryFile() as archive_file:
        size = 0
        while chunk := response.read(1024 * 1024):
            size += len(chunk)
            if size > 128 * 1024 * 1024:
                raise RuntimeError('Worker source archive exceeds the build size limit')
            archive_file.write(chunk)
        archive_file.seek(0)
        with tarfile.open(fileobj=archive_file, mode='r:gz') as archive:
            for member in archive:
                relative = source_destination(member.name)
                if relative is None or not member.isfile():
                    continue
                target = destination.joinpath(*relative.parts)
                target.parent.mkdir(parents=True, exist_ok=True)
                with archive.extractfile(member) as source, target.open('wb') as output:
                    shutil.copyfileobj(source, output)
    if not all((destination / part).is_dir() for part in SOURCE_PARTS):
        raise RuntimeError('The deployment archive is missing worker source packages')
    if not all((destination / part).is_file() for part in SOURCE_FILES):
        raise RuntimeError('The deployment archive is missing worker entry points or requirements')


def native_environment(runtime):
    native = runtime / 'native'
    triplet = 'aarch64-linux-gnu' if platform.machine() == 'aarch64' else 'x86_64-linux-gnu'
    library_dirs = [native / 'usr/lib' / triplet, native / 'lib' / triplet,
                    native / 'usr/lib', native / 'lib']
    environment = dict(os.environ)
    environment.update({
        'PLAYWRIGHT_BROWSERS_PATH': str(runtime / 'browsers'),
        'PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT': '120000',
        'PATH': os.pathsep.join([str(native / 'usr/bin'), str(runtime / 'venv/bin'), os.environ.get('PATH', '')]),
        'LD_LIBRARY_PATH': os.pathsep.join(filter(None, [*map(str, library_dirs), os.environ.get('LD_LIBRARY_PATH', '')])),
        'PYTHONDONTWRITEBYTECODE': '1',
    })
    tessdata = native / 'usr/share/tesseract-ocr/5/tessdata'
    if (tessdata / 'eng.traineddata').is_file():
        environment['TESSDATA_PREFIX'] = str(tessdata)
    return environment


def prepare_system_libraries(runtime):
    apt = runtime / 'apt'
    archives = apt / 'cache/archives'
    for folder in (apt / 'lists/partial', archives / 'partial'):
        folder.mkdir(parents=True, exist_ok=True)
    options = ['-o', f'Dir::State::lists={apt / "lists"}',
               '-o', f'Dir::State::extended_states={apt / "extended_states"}',
               '-o', f'Dir::Cache={apt / "cache"}',
               '-o', f'Dir::Cache::archives={archives}',
               '-o', 'Debug::NoLocking=true', '-o', f'APT::Sandbox::User={getpass.getuser()}']
    run(['apt-get', *options, 'update'])
    run(['apt-get', *options, '--download-only', '--yes', '--no-install-recommends',
         'install', *SYSTEM_PACKAGES])
    native = runtime / 'native'
    native.mkdir(exist_ok=True)
    for package in archives.glob('*.deb'):
        # Keep the host's loader and glibc together. All other files are private
        # and selected only for worker subprocesses through LD_LIBRARY_PATH.
        if package.name.split('_')[0] in ('libc6', 'libc-bin', 'libc6-dev', 'libc-dev-bin'):
            continue
        run(['dpkg-deb', '--extract', package, native])
    host_tessdata = Path('/usr/share/tesseract-ocr/5/tessdata')
    if host_tessdata.is_dir():
        shutil.copytree(host_tessdata, native / 'usr/share/tesseract-ocr/5/tessdata', dirs_exist_ok=True)


def main():
    if sys.platform != 'linux':
        raise RuntimeError('Native Render worker preparation requires Linux')
    RUNTIME.mkdir(exist_ok=True)
    ready = RUNTIME / 'ready.json'
    ready.unlink(missing_ok=True)
    project = RUNTIME / 'project'
    project.mkdir(exist_ok=True)
    print('Bundling scheduler sources for this deployment.', flush=True)
    prepare_sources(project)
    python = RUNTIME / 'venv/bin/python'
    if not python.is_file():
        run([sys.executable, '-m', 'venv', '--without-pip', RUNTIME / 'venv'])
    print('Installing the pinned Python worker dependencies.', flush=True)
    run([sys.executable, '-m', 'pip', '--python', RUNTIME / 'venv', 'install',
         '--retries', '5', '--timeout', '120',
         '-r', project / 'ingestion/requirements.lock.txt',
         '-r', project / 'requirements-scheduler.lock.txt'])
    print('Preparing browser and OCR system libraries without changing the host.', flush=True)
    prepare_system_libraries(RUNTIME)
    environment = native_environment(RUNTIME)
    run([python, '-m', 'playwright', 'install', '--only-shell', 'chromium'], env=environment)
    print('Verifying Python, Chromium and Tesseract before publishing the build.', flush=True)
    run([python, '-c',
         'import psycopg,pyarrow,dotenv,pymupdf,requests,bs4; '
         'from playwright.sync_api import sync_playwright; '
         'p=sync_playwright().start(); '
         'b=p.chromium.launch(headless=True,args=["--no-sandbox","--disable-dev-shm-usage"]); '
         'b.close(); p.stop()'], env=environment)
    run(['tesseract', '--version'], env=environment)
    ready.write_text(json.dumps({'version': 1, 'kind': 'native-node'}), encoding='utf-8')
    print('Native Render workers are ready; npm start will use the prepared runtime.', flush=True)


if __name__ == '__main__':
    main()
