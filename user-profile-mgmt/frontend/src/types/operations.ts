export type Freshness = "fresh" | "stale" | "unknown";
export interface SyncAttempt {
  runId: string;
  jobType: string;
  status: string;
  startedAt: string | null;
  completedAt: string | null;
  recordsRead: number | null;
  insertedCount: number | null;
  updatedCount: number | null;
  skippedCount: number | null;
  rejectedCount: number | null;
  sourceUnchanged: boolean;
}
export interface SchedulerJob {
  id: string;
  name: string;
  state: string;
  schedule: string;
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastExitCode: number | null;
  taskError: string | null;
  data: {
    lastCheckedAt: string | null;
    freshness: Freshness;
    summary: string;
    metrics: Record<string, string | number | null>;
    issues: Array<{ name: string; message: string }>;
  };
}
export interface OperationLog {
  id: string;
  at: string;
  level: "info" | "warn" | "error";
  service: "api" | "database" | "scheduler";
  message: string;
  method?: string;
  route?: string;
  statusCode?: number;
  durationMs?: number;
}
export interface SifSnapshot {
  checkedAt: string;
  timezone: string;
  api: { status: string; startedAt: string; uptimeSeconds: number };
  database: {
    status: string;
    latencyMs: number | null;
    connections: number | null;
    storageBytes: number | null;
    pool: {
      total: number | null;
      idle: number | null;
      waiting: number | null;
    } | null;
  };
  schedulerMode: string;
  pipeline: { checkedAt: string; jobs: SchedulerJob[] } | null;
  sync: {
    lastAttemptedSync: SyncAttempt | null;
    lastSuccessfulSync: SyncAttempt | null;
    failedRuns: Array<SyncAttempt | null>;
    sourceFreshness: {
      status: Freshness;
      manifestGeneratedAt: string | null;
      ageSeconds: number | null;
      thresholdMinutes: number;
    };
    datasets: Array<{
      name: string;
      lastCheckedAt: string | null;
      lastSuccessfulImportAt: string | null;
      sourceGeneratedAt: string | null;
      sourceFreshness: Freshness;
      checkFreshness: Freshness;
      sourceRows: number | null;
      databaseRows: number | null;
    }>;
  } | null;
  logs: OperationLog[];
  logRetention: { capacity: number; scope: string };
}
export interface SifOperations {
  status:
    | "connected"
    | "configuration_required"
    | "unauthorized"
    | "invalid_response"
    | "unreachable";
  message: string | null;
  checkedAt: string;
  snapshot: SifSnapshot | null;
}
