import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify from "fastify";
import type pg from "pg";
import { registerOperations } from "../src/routes/operations.js";
import {
  OperationsEvents,
  operationsSync,
} from "../src/services/operations-monitor.js";

function fakePool(fail = false) {
  return {
    totalCount: 2,
    idleCount: 1,
    waitingCount: 0,
    async query(sql: string) {
      if (fail) throw new Error("postgresql://private:password@secret-host/db");
      return {
        rows: sql.includes("current_schema")
          ? [{ database: "test", schema: "public" }]
          : sql.includes("numbackends")
            ? [{ connections: 2, bytes: "1024" }]
            : [],
      };
    },
  } as unknown as pg.Pool;
}
const monitor = async () => ({
  checkedAt: new Date().toISOString(),
  timezone: "Asia/Kolkata",
  jobs: [],
});

test("operations endpoint fails closed without a key, and rejects absent/wrong credentials before checks", async () => {
  for (const key of [null, "server-monitor-secret"]) {
    const app = Fastify();
    let checks = 0;
    registerOperations(app, fakePool(), {
      key,
      expectedDatabase: "test",
      threshold: 1440,
      mode: "external",
      events: new OperationsEvents(),
      monitor: async () => {
        checks++;
        return monitor();
      },
    });
    try {
      for (const authorization of [
        undefined,
        "Bearer incorrect",
        "Basic server-monitor-secret",
      ]) {
        const response = await app.inject({
          url: "/api/admin/operations",
          headers: authorization ? { authorization } : {},
        });
        assert.equal(response.statusCode, key ? 401 : 503);
        assert.equal(response.headers["cache-control"], "no-store");
      }
      assert.equal(checks, 0);
    } finally {
      await app.close();
    }
  }
});

test("concurrent portal polls share one snapshot and retain independently successful checks", async () => {
  const app = Fastify();
  let checks = 0;
  registerOperations(app, fakePool(true), {
    key: "server-monitor-secret",
    expectedDatabase: "test",
    threshold: 1440,
    mode: "windows-tasks",
    events: new OperationsEvents(),
    monitor: async () => {
      checks++;
      return monitor();
    },
  });
  try {
    const responses = await Promise.all(
      Array.from({ length: 3 }, () =>
        app.inject({
          url: "/api/admin/operations",
          headers: { authorization: "Bearer server-monitor-secret" },
        }),
      ),
    );
    assert.equal(checks, 1);
    for (const response of responses) {
      assert.equal(response.statusCode, 200);
      const data = response.json().data;
      assert.equal(data.database.status, "unavailable");
      assert.equal(data.sync, null);
      assert.equal(data.pipeline.timezone, "Asia/Kolkata");
      assert.equal(data.api.status, "online");
      assert.ok(!response.body.includes("secret-host"));
      assert.ok(!response.body.includes("server-monitor-secret"));
    }
  } finally {
    await app.close();
  }
});

test("operations shows real database stats without inventing zero when metadata grants fail", async () => {
  const app = Fastify();
  registerOperations(app, fakePool(), {
    key: "server-monitor-secret",
    expectedDatabase: "test",
    threshold: 1440,
    mode: "external",
    events: new OperationsEvents(),
    monitor,
  });
  try {
    const response = await app.inject({
      url: "/api/admin/operations",
      headers: { authorization: "Bearer server-monitor-secret" },
    });
    const data = response.json().data;
    assert.equal(data.database.status, "connected");
    assert.equal(data.database.connections, 2);
    assert.equal(data.database.storageBytes, 1024);
    assert.equal(data.sync.datasets.length, 0);
  } finally {
    await app.close();
  }
});

test("structured API log window is bounded, excludes monitor polls and does not log unmatched URLs", () => {
  const events = new OperationsEvents();
  for (let i = 0; i < 350; i++)
    events.request("GET", "/api/funds/:slug", 200, 1.5);
  events.request("GET", "/api/admin/operations", 200, 1);
  assert.equal(events.snapshot().length, 300);
  events.request("GET", undefined, 404, 1);
  assert.equal(events.snapshot()[0]?.route, "[unmatched route]");
  assert.equal(events.snapshot()[0]?.level, "warn");
  assert.ok(
    events.snapshot().every((event) => !event.message.includes("operations")),
  );
});

test("an unchanged source check refreshes check freshness without changing the last import or leaking run errors", async () => {
  const now = new Date();
  const old = new Date(now.getTime() - 4 * 60 * 60000);
  const pool = {
    query: async (sql: string) => ({
      rows: sql.includes("tigzig_sync_file_versions")
        ? [
            {
              datasetName: "nav",
              manifestGeneratedAt: now,
              lastCheckedAt: old,
              lastSuccessfulImportAt: old,
              manifestRowCount: 10,
              databaseRowCount: 10,
            },
          ]
        : sql.includes("status IN")
          ? []
          : [
              {
                runId: "run-1",
                sourceUnchanged: true,
                startedAt: now,
                completedAt: now,
                status: "succeeded",
                jobType: "sync",
                errorMessage: "secret upstream details",
                recordsRead: 0,
                insertedCount: 0,
                updatedCount: 0,
                rejectedCount: 0,
                skippedCount: 0,
              },
            ],
    }),
  } as unknown as pg.Pool;
  const data = await operationsSync(pool, 1440);
  assert.equal(data.datasets[0]?.checkFreshness, "fresh");
  assert.equal(data.datasets[0]?.lastCheckedAt, now);
  assert.equal(data.datasets[0]?.lastSuccessfulImportAt, old);
  assert.ok(!JSON.stringify(data).includes("secret upstream details"));
});
