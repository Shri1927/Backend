import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import { apiError } from "../utils/http.js";
import {
  databaseHealth,
  operationsSync,
  OperationsEvents,
} from "../services/operations-monitor.js";
import { boundedCheck, type JobMonitor } from "../services/pipeline-monitor.js";

export function registerOperations(
  app: FastifyInstance,
  pool: pg.Pool,
  options: {
    key: string | null;
    expectedDatabase: string;
    threshold: number;
    mode: string;
    monitor: () => Promise<{ jobs: JobMonitor[] }>;
    events: OperationsEvents;
  },
) {
  let cached: { until: number; pending: Promise<unknown> } | undefined;
  app.get(
    "/api/admin/operations",
    {
      preHandler: async (request, reply) => {
        reply.header("Cache-Control", "no-store");
        if (!options.key)
          return apiError(
            reply,
            503,
            "MONITOR_NOT_CONFIGURED",
            "The operations monitor is not configured.",
          );
        const supplied = Buffer.from(
          request.headers.authorization?.replace(/^Bearer /, "") ?? "",
        );
        const expected = Buffer.from(options.key);
        if (
          !request.headers.authorization?.startsWith("Bearer ") ||
          supplied.length !== expected.length ||
          !timingSafeEqual(supplied, expected)
        ) {
          return apiError(
            reply,
            401,
            "UNAUTHORIZED",
            "Administrative authentication is required.",
          );
        }
      },
    },
    async () => {
      if (!cached || cached.until <= Date.now()) {
        const pending = (async () => {
          // Reuse the existing small pool and coalesce simultaneous portal polls.
          const database = await boundedCheck(
            databaseHealth(pool, options.expectedDatabase),
          ).catch(() => ({
            status: "unavailable",
            latencyMs: null,
            connections: null,
            storageBytes: null,
            pool: null,
          }));
          const pipeline = await boundedCheck(options.monitor()).catch(
            () => null,
          );
          const sync = await boundedCheck(
            operationsSync(pool, options.threshold),
          ).catch(() => null);
          if (pipeline) options.events.observeJobs(pipeline.jobs);
          options.events.add(
            "database",
            database.status === "connected" ? "info" : "error",
            database.status === "connected"
              ? "Database connectivity check succeeded."
              : "Database connectivity check failed.",
          );
          return {
            checkedAt: new Date().toISOString(),
            timezone: "Asia/Kolkata",
            api: {
              status: "online",
              startedAt: options.events.startedAt,
              uptimeSeconds: Math.floor(process.uptime()),
            },
            database,
            schedulerMode: options.mode,
            pipeline,
            sync,
            logRetention: {
              capacity: 300,
              scope:
                "Current API process; resets on restart. Scheduler snapshots and sync attempts are stored separately.",
            },
          };
        })();
        const entry = { until: Infinity, pending };
        cached = entry;
        void pending.finally(() => {
          entry.until = Date.now() + 15000;
        });
      }
      const data = await cached.pending;
      return {
        success: true,
        data: { ...(data as object), logs: options.events.snapshot() },
      };
    },
  );
}
