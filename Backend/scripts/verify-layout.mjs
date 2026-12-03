// Read-only check of the moved API, its worker paths and the existing database.
// Run `npm run build` first, then `node scripts/verify-layout.mjs` from Backend.
import assert from 'node:assert/strict';
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readConfig } from '../dist/config/env.js';
import { buildApp } from '../dist/app.js';
import { workerRuntime } from '../dist/services/worker-runtime.js';
import { readFactsheetData } from '../dist/services/pipeline-monitor.js';

const schedulerRoot = fileURLToPath(new URL('../../Schedular/', import.meta.url));
const config = readConfig({ ...process.env, INTERNAL_SCHEDULERS_ENABLED: 'false', LOG_LEVEL: 'silent' });
const runtime = workerRuntime(config);
assert.ok(existsSync(runtime.worker), 'Scheduled worker entry point is missing');
assert.equal(realpathSync(runtime.cwd), realpathSync(schedulerRoot));
const factsheets = await readFactsheetData();
assert.ok(factsheets.lastCheckedAt, 'Existing factsheet monitor output was not found');
console.log('Worker paths and existing factsheet output resolve through the new layout.');

const app = await buildApp(config);
try {
  for (const url of ['/health', '/api/liveTicker', '/api/sync/status']) {
    const response = await app.inject({ method: 'GET', url });
    assert.equal(response.statusCode, 200, `${url} did not respond successfully`);
    if (url === '/health') assert.equal(response.json().database, 'connected');
    if (url === '/api/liveTicker') assert.ok(response.json().data.length > 0);
    if (url === '/api/sync/status') assert.equal(response.json().data.backend.database, 'connected');
    console.log(`${url}: OK`);
  }
} finally {
  await app.close();
}
