import { z } from "zod";
import { env } from "../../config/env.js";
import { isPrivateResearchBridge } from '../../config/publicUrls.js';

const date = z.string().datetime({ offset: true }).nullable();
const count = z.number().nonnegative().nullable();
const metric = z.union([z.string().max(2000), z.number(), z.null()]);
const job = z.object({
  id: z.string(),
  name: z.string(),
  state: z.enum([
    "running",
    "queued",
    "succeeded",
    "failed",
    "disabled",
    "not_run",
    "missing",
    "unavailable",
  ]),
  schedule: z.string(),
  lastRunAt: date,
  nextRunAt: date,
  lastExitCode: z.number().nullable(),
  taskError: z.string().nullable(),
  data: z.object({
    lastCheckedAt: date,
    freshness: z.enum(["fresh", "stale", "unknown"]),
    summary: z.string(),
    metrics: z.record(z.string(), metric),
    issues: z
      .array(z.object({ name: z.string(), message: z.string() }))
      .max(200),
  }),
});
const run = z
  .object({
    runId: z.string(),
    jobType: z.string(),
    status: z.string(),
    startedAt: date,
    completedAt: date,
    recordsRead: count,
    insertedCount: count,
    updatedCount: count,
    rejectedCount: count,
    skippedCount: count,
    sourceUnchanged: z.boolean(),
  })
  .nullable();
const snapshot = z.object({
  checkedAt: z.string().datetime({ offset: true }),
  timezone: z.literal("Asia/Kolkata"),
  api: z.object({
    status: z.literal("online"),
    startedAt: z.string(),
    uptimeSeconds: z.number(),
  }),
  database: z.object({
    status: z.enum(["connected", "unavailable"]),
    latencyMs: count,
    connections: count,
    storageBytes: count,
    pool: z.object({ total: count, idle: count, waiting: count }).nullable(),
  }),
  schedulerMode: z.enum(["internal", "windows-tasks", "external"]),
  pipeline: z
    .object({
      checkedAt: z.string(),
      timezone: z.string(),
      backend: z.object({ status: z.string(), database: z.string() }),
      jobs: z.array(job).max(10),
    })
    .nullable(),
  sync: z
    .object({
      lastAttemptedSync: run,
      lastSuccessfulSync: run,
      failedRuns: z.array(run).max(10),
      sourceFreshness: z.object({
        status: z.enum(["fresh", "stale", "unknown"]),
        manifestGeneratedAt: date,
        ageSeconds: count,
        thresholdMinutes: z.number(),
      }),
      datasets: z
        .array(
          z.object({
            name: z.string(),
            lastCheckedAt: date,
            lastSuccessfulImportAt: date,
            sourceGeneratedAt: date,
            sourceFreshness: z.enum(["fresh", "stale", "unknown"]),
            checkFreshness: z.enum(["fresh", "stale", "unknown"]),
            sourceRows: count,
            databaseRows: count,
          }),
        )
        .max(30),
    })
    .nullable(),
  logs: z
    .array(
      z.object({
        id: z.string(),
        at: z.string(),
        level: z.enum(["info", "warn", "error"]),
        service: z.enum(["api", "database", "scheduler"]),
        message: z.string().max(2000),
        method: z.string().optional(),
        route: z.string().optional(),
        statusCode: z.number().optional(),
        durationMs: z.number().optional(),
      }),
    )
    .max(300),
  logRetention: z.object({ capacity: z.number(), scope: z.string() }),
});

export async function getSifOperations({
  config = env,
  fetchImpl = fetch,
} = {}) {
  const unavailable = (status, message) => ({
    status,
    message,
    checkedAt: new Date().toISOString(),
    snapshot: null,
  });
  if (!config.SIF_API_BASE_URL || !config.SIF_MONITOR_API_KEY) {
    return unavailable(
      "configuration_required",
      "Configure the SIF API origin and monitoring credential on the identity server.",
    );
  }
  try {
    const origin = new URL(config.SIF_API_BASE_URL);
    if (
      origin.username ||
      origin.password ||
      origin.search ||
      origin.hash ||
      origin.pathname !== "/" ||
      !["http:", "https:"].includes(origin.protocol) ||
      (config.NODE_ENV !== "development" &&
        config.NODE_ENV !== "test" &&
        origin.protocol !== "https:" && !isPrivateResearchBridge(origin, config))
    ) {
      return unavailable(
        "configuration_required",
        "The SIF API origin must use HTTPS or the explicitly configured private research service.",
      );
    }
    const response = await fetchImpl(new URL("/api/admin/operations", origin), {
      headers: {
        Authorization: `Bearer ${config.SIF_MONITOR_API_KEY}`,
        Accept: "application/json",
      },
      redirect: "error",
      signal: AbortSignal.timeout(40000),
    });
    if (response.status === 401 || response.status === 403) {
      return unavailable(
        "unauthorized",
        "The SIF API rejected the server monitoring credential.",
      );
    }
    if (!response.ok)
      return unavailable(
        "unreachable",
        "The SIF operations endpoint is unavailable.",
      );
    // Strip extra fields instead of proxying arbitrary upstream diagnostics.
    const body = z
      .object({ success: z.literal(true), data: snapshot })
      .safeParse(await response.json());
    if (!body.success)
      return unavailable(
        "invalid_response",
        "The SIF API returned an incompatible monitoring response.",
      );
    return {
      status: "connected",
      message: null,
      checkedAt: new Date().toISOString(),
      snapshot: body.data.data,
    };
  } catch {
    return unavailable(
      "unreachable",
      "The SIF API could not be reached within the monitoring timeout.",
    );
  }
}
