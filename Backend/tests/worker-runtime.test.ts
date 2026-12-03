import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { readConfig } from '../src/config/env.js';
import { workerRuntime } from '../src/services/worker-runtime.js';

const config = readConfig({ PGHOST: 'localhost', PGDATABASE: 'VB-SIF', PGUSER: 'reader', PGPASSWORD: 'test' });

function runtimeFolder() {
  const root = mkdtempSync(join(tmpdir(), 'sif-worker-runtime-'));
  mkdirSync(join(root, 'venv/bin'), { recursive: true });
  mkdirSync(join(root, 'project/scripts'), { recursive: true });
  writeFileSync(join(root, 'ready.json'), '{"version":1}');
  writeFileSync(join(root, 'venv/bin/python'), 'test executable');
  writeFileSync(join(root, 'project/scripts/run_server_job.py'), '# test worker');
  return root;
}

test('prepared Node runtime replaces stale Docker paths and bundles all worker paths', () => {
  const root = runtimeFolder();
  try {
    const result = workerRuntime({ ...config, scheduler: { ...config.scheduler, python: '/opt/venv/bin/python' } },
      root, { FACTSHEET_DATA_DIR: '/app/db-test/data/factsheets', PATH: 'host-bin' });
    assert.equal(result.python, join(root, 'venv/bin/python'));
    assert.equal(result.worker, join(root, 'project/scripts/run_server_job.py'));
    assert.equal(result.cwd, join(root, 'project'));
    assert.equal(result.data, join(root, 'data/factsheets'));
    assert.equal(result.extra.PLAYWRIGHT_BROWSERS_PATH, join(root, 'browsers'));
    assert.ok(!result.extra.LD_LIBRARY_PATH!.endsWith(process.platform === 'win32' ? ';' : ':'));
    assert.ok(!result.extra.TESSDATA_PREFIX);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('prepared runtime preserves an explicit data directory and rejects an incomplete build', () => {
  const root = runtimeFolder();
  try {
    const result = workerRuntime(config, root, { FACTSHEET_DATA_DIR: 'data/factsheets' });
    assert.equal(result.data, join(root, 'project/data/factsheets'));
    rmSync(join(root, 'venv/bin/python'));
    assert.throws(() => workerRuntime(config, root), /incomplete/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('container and local runtimes keep their configured interpreter when no native bundle exists', () => {
  const root = mkdtempSync(join(tmpdir(), 'sif-worker-runtime-'));
  try {
    const result = workerRuntime(config, root, { FACTSHEET_DATA_DIR: '/custom/factsheets' });
    assert.equal(result.python, config.scheduler.python);
    assert.equal(result.data, '/custom/factsheets');
    assert.deepEqual(result.extra, {});
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('separate Backend and Schedular folders resolve the real worker without compatibility links', () => {
  const root = mkdtempSync(join(tmpdir(), 'sif-worker-runtime-'));
  try {
    const result = workerRuntime(config, root, {});
    const scheduler = fileURLToPath(new URL('../../Schedular/', import.meta.url));
    assert.equal(realpathSync(result.cwd), realpathSync(scheduler));
    assert.equal(result.worker, join(scheduler, 'scripts/run_server_job.py'));
    assert.ok(existsSync(result.worker));
    assert.equal(result.data, join(scheduler, 'data/factsheets/'));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
