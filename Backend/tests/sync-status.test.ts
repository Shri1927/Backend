import assert from 'node:assert/strict';
import { test } from 'node:test';
import Fastify from 'fastify';
import type pg from 'pg';
import { registerAdminSync } from '../src/routes/admin-sync.js';

test('one sync status request succeeds with only one query in flight and preserves every result', async () => {
  let active = 0;
  let peak = 0;
  const manifestGeneratedAt = new Date();
  const dataset = { datasetName: 'nav', manifestGeneratedAt, databaseRowCount: 123 };
  const pool = { query: async (sql: string) => {
    active++;
    peak = Math.max(peak, active);
    try {
      assert.equal(active, 1, 'A status request exhausted the one-query connection budget');
      await new Promise<void>((resolve) => setImmediate(resolve));
      return { rows: sql.includes('tigzig_sync_file_versions') ? [dataset]
        : sql.includes("status='succeeded'") ? [{ runId: 'success' }]
          : sql.includes("status IN ('failed','interrupted')") ? [{ runId: 'failure' }]
            : [{ runId: 'attempt' }] };
    } finally { active--; }
  } } as unknown as pg.Pool;
  const app = Fastify({ logger: false });
  registerAdminSync(app, pool, 1440, null);
  try {
    const response = await app.inject('/api/admin/tigzig/sync/status');
    assert.equal(response.statusCode, 200);
    const data = response.json().data;
    assert.equal(data.lastAttemptedSync.runId, 'attempt');
    assert.equal(data.lastSuccessfulSync.runId, 'success');
    assert.deepEqual(data.failedRuns, [{ runId: 'failure' }]);
    assert.deepEqual(data.datasets, [{ ...dataset, manifestGeneratedAt: manifestGeneratedAt.toISOString() }]);
    assert.equal(data.sourceFreshness.status, 'fresh');
    assert.equal(peak, 1);
    assert.equal(active, 0);
  } finally { await app.close(); }
});

test('admin sync status hides database error details', async () => {
  const app = Fastify({ logger: false });
  const pool = { query: async () => { throw new Error('secret credential'); } } as unknown as pg.Pool;
  registerAdminSync(app, pool, 1440, null);
  try {
    const response = await app.inject({ method: 'GET', url: '/api/admin/tigzig/sync/status' });
    assert.equal(response.statusCode, 503);
    assert.deepEqual(response.json(), {
      success: false,
      error: { code: 'SYNC_STATUS_UNAVAILABLE', message: 'Sync status is unavailable' }
    });
    assert.ok(!response.body.includes('secret credential'));
  } finally { await app.close(); }
});

test('configured admin endpoint requires a bearer key before querying', async () => {
  const app = Fastify({ logger: false });
  let queried = false;
  const pool = { query: async () => { queried = true; return { rows: [] }; } } as unknown as pg.Pool;
  registerAdminSync(app, pool, 1440, 'expected-key');
  try {
    const denied = await app.inject({ method: 'GET', url: '/api/admin/tigzig/sync/status' });
    assert.equal(denied.statusCode, 401);
    assert.equal(queried, false);
    const allowed = await app.inject({
      method: 'GET', url: '/api/admin/tigzig/sync/status',
      headers: { authorization: 'Bearer expected-key' }
    });
    assert.equal(allowed.statusCode, 200);
    assert.equal(queried, true);
  } finally { await app.close(); }
});
