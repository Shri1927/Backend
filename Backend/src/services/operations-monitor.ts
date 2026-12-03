import type pg from "pg";
import { randomUUID } from "node:crypto";
import { verifyDatabase } from "../config/database.js";
import { checkFreshness, type JobMonitor } from "./pipeline-monitor.js";
import { getSyncStatus } from "./sync-status.js";

type Level = "info" | "warn" | "error";
type Service = "api" | "database" | "scheduler";
interface OperationEvent {
  id: string;
  at: string;
  level: Level;
  service: Service;
  message: string;
  method?: string;
  route?: string;
  statusCode?: number;
  durationMs?: number;
}

/** Bounded, structured events only. Never collect bodies, headers or raw URLs. */
export class OperationsEvents {
  readonly startedAt = new Date().toISOString();
  private events: OperationEvent[] = [];
  private jobStates = new Map<string, string>();

  add(
    service: Service,
    level: Level,
    message: string,
    details: Pick<
      OperationEvent,
      "method" | "route" | "statusCode" | "durationMs"
    > = {},
  ) {
    this.events.push({
      id: randomUUID(),
      at: new Date().toISOString(),
      service,
      level,
      message,
      ...details,
    });
    if (this.events.length > 300) this.events.shift();
  }

  request(
    method: string,
    route: string | undefined,
    statusCode: number,
    durationMs: number,
  ) {
    if (route?.startsWith("/api/admin/operations") || method === "OPTIONS")
      return;
    // route is Fastify's registered template; unmatched paths can contain secrets.
    this.add(
      "api",
      statusCode >= 500 ? "error" : statusCode >= 400 ? "warn" : "info",
      `${method} ${route ?? "[unmatched route]"} returned ${statusCode}.`,
      {
        method,
        route: route ?? "[unmatched route]",
        statusCode,
        durationMs: Math.round(durationMs),
      },
    );
  }

  snapshot() {
    return [...this.events].reverse();
  }

  observeJobs(jobs: JobMonitor[]) {
    for (const job of jobs) {
      const fingerprint = JSON.stringify([
        job.state,
        job.lastRunAt,
        job.data.lastCheckedAt,
        job.data.freshness,
        job.taskError,
      ]);
      if (this.jobStates.get(job.id) === fingerprint) continue;
      this.jobStates.set(job.id, fingerprint);
      const level = ["failed", "missing", "unavailable"].includes(job.state)
        ? "error"
        : job.data.freshness !== "fresh" || job.data.issues.length
          ? "warn"
          : "info";
      this.add(
        "scheduler",
        level,
        `${job.name}: observed ${job.state}; check freshness ${job.data.freshness}. ${job.data.summary}`,
      );
    }
  }
}

export async function databaseHealth(pool: pg.Pool, expectedDatabase: string) {
  const start = performance.now();
  try {
    await verifyDatabase(pool, expectedDatabase);
  } catch {
    return {
      status: "unavailable",
      latencyMs: null,
      connections: null,
      storageBytes: null,
      pool: {
        total: pool.totalCount,
        idle: pool.idleCount,
        waiting: pool.waitingCount,
      },
    };
  }
  const latencyMs = Math.round(performance.now() - start);
  let connections: number | null = null;
  let storageBytes: number | null = null;
  try {
    const result = await pool.query<{ connections: number; bytes: string }>(
      `SELECT numbackends::integer AS connections, pg_database_size(current_database())::text AS bytes
       FROM pg_stat_database WHERE datname=current_database()`,
    );
    connections = result.rows[0]?.connections ?? null;
    storageBytes = result.rows[0] ? Number(result.rows[0].bytes) : null;
  } catch {
    /* Monitoring grants can be restricted while normal database access is healthy. */
  }
  return {
    status: "connected",
    latencyMs,
    connections,
    storageBytes,
    pool: {
      total: pool.totalCount,
      idle: pool.idleCount,
      waiting: pool.waitingCount,
    },
  };
}

export async function operationsSync(pool: pg.Pool, threshold: number) {
  const data = await getSyncStatus(pool, threshold);
  // An unchanged manifest verifies every dataset without rewriting file-version
  // rows. Preserve import time, but count that successful source verification.
  const unchangedCheck = data.lastSuccessfulSync?.sourceUnchanged
    ? data.lastSuccessfulSync.completedAt
    : null;
  const safeRun = (run: typeof data.lastAttemptedSync) =>
    run
      ? {
          runId: run.runId,
          jobType: run.jobType,
          status: run.status,
          startedAt: run.startedAt,
          completedAt: run.completedAt,
          recordsRead: run.recordsRead,
          insertedCount: run.insertedCount,
          updatedCount: run.updatedCount,
          rejectedCount: run.rejectedCount,
          skippedCount: run.skippedCount,
          sourceUnchanged: run.sourceUnchanged,
        }
      : null;
  return {
    lastAttemptedSync: safeRun(data.lastAttemptedSync),
    lastSuccessfulSync: safeRun(data.lastSuccessfulSync),
    failedRuns: data.failedRuns.map(safeRun),
    sourceFreshness: data.sourceFreshness,
    datasets: data.datasets.map((dataset) => {
      const lastCheckedAt =
        unchangedCheck && unchangedCheck > dataset.lastCheckedAt
          ? unchangedCheck
          : dataset.lastCheckedAt;
      return {
        name: dataset.datasetName,
        lastCheckedAt,
        lastSuccessfulImportAt: dataset.lastSuccessfulImportAt,
        sourceGeneratedAt: dataset.manifestGeneratedAt,
        sourceFreshness: checkFreshness(
          dataset.manifestGeneratedAt?.toISOString() ?? null,
          threshold,
        ),
        checkFreshness: checkFreshness(
          lastCheckedAt?.toISOString() ?? null,
          180,
        ),
        sourceRows: dataset.manifestRowCount,
        databaseRows: dataset.databaseRowCount,
      };
    }),
  };
}
