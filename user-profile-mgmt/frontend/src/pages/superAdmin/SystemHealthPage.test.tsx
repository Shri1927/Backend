import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SystemHealthPage } from "./SystemHealthPage";
import type { SifOperations } from "@/types/operations";

const api = vi.hoisted(() => ({
  sifOperations: vi.fn(),
  systemHealth: vi.fn(),
  systemDatabase: vi.fn(),
  systemRedis: vi.fn(),
  systemEmail: vi.fn(),
}));
vi.mock("@/services/adminApi", () => ({ superAdminApi: api }));
const at = "2026-12-01T09:00:00Z";
const run = {
  runId: "run-1",
  jobType: "sync",
  status: "succeeded",
  startedAt: at,
  completedAt: at,
  recordsRead: 100,
  insertedCount: 3,
  updatedCount: 2,
  rejectedCount: 1,
  skippedCount: 94,
  sourceUnchanged: false,
};
const fixture: SifOperations = {
  status: "connected",
  checkedAt: at,
  message: null,
  snapshot: {
    checkedAt: at,
    timezone: "Asia/Kolkata",
    api: { status: "online", startedAt: at, uptimeSeconds: 1200 },
    database: {
      status: "connected",
      latencyMs: 4,
      connections: 5,
      storageBytes: 1048576,
      pool: { total: 2, idle: 1, waiting: 0 },
    },
    schedulerMode: "internal",
    pipeline: {
      checkedAt: at,
      jobs: [
        {
          id: "nav",
          name: "NAV Scheduler",
          state: "failed",
          schedule: "Every 2 hours (IST)",
          lastRunAt: at,
          nextRunAt: at,
          lastExitCode: 1,
          taskError: "The worker failed.",
          data: {
            lastCheckedAt: at,
            freshness: "fresh",
            summary: "Last data check succeeded.",
            metrics: { "Latest NAV date": "2026-11-30" },
            issues: [],
          },
        },
      ],
    },
    sync: {
      lastAttemptedSync: run,
      lastSuccessfulSync: run,
      failedRuns: [],
      sourceFreshness: {
        status: "stale",
        manifestGeneratedAt: at,
        ageSeconds: 3000,
        thresholdMinutes: 1440,
      },
      datasets: [
        {
          name: "nav",
          lastCheckedAt: at,
          lastSuccessfulImportAt: at,
          sourceGeneratedAt: at,
          sourceFreshness: "stale",
          checkFreshness: "fresh",
          sourceRows: 100,
          databaseRows: 101,
        },
      ],
    },
    logs: [
      {
        id: "event-1",
        at,
        service: "api",
        level: "error",
        message: "GET /api/funds returned 500.",
        statusCode: 500,
        durationMs: 9,
      },
      {
        id: "event-2",
        at,
        service: "scheduler",
        level: "info",
        message: "Internal nav worker started.",
      },
    ],
    logRetention: {
      capacity: 300,
      scope: "Current process; resets on restart.",
    },
  },
};
function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return render(
    <QueryClientProvider client={client}>
      <SystemHealthPage />
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  api.sifOperations.mockResolvedValue(structuredClone(fixture));
  api.systemHealth.mockResolvedValue([]);
  api.systemDatabase.mockResolvedValue({
    operational: true,
    activeConnections: 3,
    storageBytes: 1000,
    latencyMs: 1,
  });
  api.systemRedis.mockResolvedValue({ operational: true });
  api.systemEmail.mockResolvedValue({ smtpOperational: true });
});
afterEach(cleanup);

it("shows SIF health by default and keeps worker execution distinct from data freshness", async () => {
  mount();
  expect(await screen.findByText("NAV Scheduler")).toBeTruthy();
  expect(screen.getByText("failed")).toBeTruthy();
  expect(screen.getAllByText("stale")).toHaveLength(2);
  expect(screen.getByText("The worker failed.")).toBeTruthy();
  expect(screen.getAllByText(/1 Dec 2026/).length).toBeGreaterThan(0);
  expect(api.systemEmail).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("tab", { name: "Identity services" }));
  expect(await screen.findByText("SMTP Email OTP Delivery")).toBeTruthy();
  expect(api.systemEmail).toHaveBeenCalledOnce();
});
it("filters operational logs and displays deduplicated persistent sync attempts", async () => {
  mount();
  await screen.findByText("Internal nav worker started.");
  fireEvent.change(screen.getByLabelText("Log service"), {
    target: { value: "scheduler" },
  });
  expect(screen.queryByText("GET /api/funds returned 500.")).toBeNull();
  expect(screen.getByText("Internal nav worker started.")).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Log level"), {
    target: { value: "error" },
  });
  expect(screen.getByText("No events match these filters.")).toBeTruthy();
  fireEvent.click(screen.getByRole("tab", { name: "NAV sync attempts" }));
  const table = screen.getByRole("table", { name: /Latest attempted/ });
  expect(within(table).getAllByRole("row")).toHaveLength(2);
  expect(within(table).getByText("succeeded")).toBeTruthy();
});
it("shows configuration errors without inventing healthy service cards", async () => {
  api.sifOperations.mockResolvedValue({
    status: "configuration_required",
    snapshot: null,
    checkedAt: at,
    message:
      "Configure the SIF API origin and monitoring credential on the identity server.",
  });
  mount();
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.queryByText("online")).toBeNull();
  expect(screen.queryByText("Database & connection pool")).toBeNull();
});
it("retains the last snapshot with a visible stale warning when a refresh fails", async () => {
  mount();
  await screen.findByText("NAV Scheduler");
  api.sifOperations.mockRejectedValue(new Error("offline"));
  fireEvent.click(screen.getByRole("button", { name: "Refresh checks" }));
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toContain(
      "last successful check",
    ),
  );
  expect(screen.getByText("NAV Scheduler")).toBeTruthy();
});
it("shows unavailable metadata and partial scheduler checks without claiming an outage elsewhere", async () => {
  const data = structuredClone(fixture);
  data.snapshot!.pipeline = null;
  data.snapshot!.sync = null;
  data.snapshot!.database.connections = null;
  data.snapshot!.database.storageBytes = null;
  api.sifOperations.mockResolvedValue(data);
  mount();
  expect(
    await screen.findByText(/Scheduler checks are unavailable/),
  ).toBeTruthy();
  expect(screen.getByText("online")).toBeTruthy();
  expect(screen.getAllByText("Unavailable").length).toBeGreaterThan(0);
});

it("flags publisher issues even when a scheduler exits successfully with a fresh check", async () => {
  const data = structuredClone(fixture);
  data.snapshot!.pipeline!.jobs[0].state = "succeeded";
  data.snapshot!.pipeline!.jobs[0].taskError = null;
  data.snapshot!.pipeline!.jobs[0].data.issues = [
    { name: "Publisher", message: "Publisher access was denied." },
  ];
  api.sifOperations.mockResolvedValue(data);
  mount();
  expect(await screen.findByText("attention")).toBeTruthy();
  expect(screen.getByText("succeeded")).toBeTruthy();
  expect(screen.getByText(/Publisher access was denied/)).toBeTruthy();
});
