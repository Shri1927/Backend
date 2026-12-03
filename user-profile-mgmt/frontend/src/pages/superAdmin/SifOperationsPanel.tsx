import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  Clock3,
  Database,
  RefreshCw,
  Workflow,
  AlertTriangle,
} from "lucide-react";
import { superAdminApi } from "@/services/adminApi";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import type {
  SchedulerJob,
  SifSnapshot,
  SyncAttempt,
} from "@/types/operations";

const fmt = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  dateStyle: "medium",
  timeStyle: "medium",
});
function time(value: string | null | undefined) {
  if (!value) return "Not recorded";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return Number.isFinite(Date.parse(value))
    ? fmt.format(new Date(value))
    : "Not recorded";
}
const number = (value: number | null | undefined) =>
  value == null ? "Unavailable" : value.toLocaleString("en-IN");
function Badge({ value }: { value: string }) {
  const tone = [
    "online",
    "connected",
    "fresh",
    "succeeded",
    "healthy",
    "info",
  ].includes(value)
    ? "bg-emerald-50 text-emerald-800 ring-emerald-200"
    : [
          "failed",
          "unavailable",
          "unreachable",
          "error",
          "unauthorized",
        ].includes(value)
      ? "bg-red-50 text-red-800 ring-red-200"
      : ["stale", "disabled", "missing", "warn", "attention"].includes(value)
        ? "bg-amber-50 text-amber-900 ring-amber-200"
        : "bg-slate-100 text-slate-700 ring-slate-200";
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium capitalize ring-1 ring-inset ${tone}`}
    >
      {value.replaceAll("_", " ")}
    </span>
  );
}
function Detail({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <dt className="text-slate-500">{label}</dt>
      <dd className="min-w-0 break-words text-right font-medium text-slate-900">
        {value}
      </dd>
    </div>
  );
}
function SchedulerCard({ job }: { job: SchedulerJob }) {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>{job.name}</CardTitle>
          <Badge value={job.state} />
        </div>
        <p className="text-sm text-slate-500">{job.schedule}</p>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <dl className="divide-y divide-slate-100">
          <Detail label="Last run" value={time(job.lastRunAt)} />
          <Detail label="Next run" value={time(job.nextRunAt)} />
          <Detail
            label="Exit code"
            value={job.lastExitCode ?? "Not recorded"}
          />
          <Detail label="Data check" value={time(job.data.lastCheckedAt)} />
          <Detail
            label="Check freshness"
            value={<Badge value={job.data.freshness} />}
          />
        </dl>
        <p className="rounded-md bg-slate-50 p-3 leading-relaxed text-slate-700">
          {job.data.summary}
        </p>
        {Object.keys(job.data.metrics).length > 0 && (
          <details>
            <summary className="cursor-pointer font-medium text-primary-700">
              Data & heartbeat details
            </summary>
            <dl className="mt-2 divide-y divide-slate-100">
              {Object.entries(job.data.metrics).map(([label, value]) => (
                <Detail
                  key={label}
                  label={label}
                  value={
                    value == null
                      ? "Unavailable"
                      : typeof value === "number"
                        ? number(value)
                        : /^\d{4}-\d{2}-\d{2}/.test(value)
                          ? time(value)
                          : value
                  }
                />
              ))}
            </dl>
          </details>
        )}
        {(job.taskError || job.data.issues.length > 0) && (
          <div className="space-y-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-950">
            {job.taskError && <p>{job.taskError}</p>}
            {job.data.issues.map((issue, i) => (
              <p key={`${issue.name}-${i}`}>
                <strong>{issue.name}:</strong> {issue.message}
              </p>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
function SyncRuns({ data }: { data: SifSnapshot["sync"] }) {
  const runs = [
    data?.lastAttemptedSync,
    data?.lastSuccessfulSync,
    ...(data?.failedRuns ?? []),
  ]
    .filter((run): run is SyncAttempt => Boolean(run))
    .filter(
      (run, i, all) => all.findIndex((item) => item.runId === run.runId) === i,
    )
    .sort(
      (a, b) =>
        (Date.parse(b.startedAt ?? "") || 0) -
        (Date.parse(a.startedAt ?? "") || 0),
    );
  if (!data)
    return (
      <p className="p-5 text-sm text-slate-500">
        Sync history is unavailable. Other service checks remain visible.
      </p>
    );
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[850px] text-left text-sm">
        <caption className="sr-only">
          Latest attempted and successful NAV syncs, and up to ten failed
          attempts
        </caption>
        <thead className="border-y border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
          <tr>
            {[
              "Started (IST)",
              "Job",
              "Result",
              "Read",
              "Inserted",
              "Updated",
              "Rejected",
              "Completed (IST)",
            ].map((label) => (
              <th key={label} className="px-5 py-3 font-medium">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {runs.map((run) => (
            <tr key={run.runId}>
              <td className="px-5 py-3 whitespace-nowrap">
                {time(run.startedAt)}
              </td>
              <td className="px-5 py-3">{run.jobType}</td>
              <td className="px-5 py-3">
                <Badge value={run.status} />
                {run.sourceUnchanged && (
                  <p className="mt-1 text-xs text-slate-500">
                    Source unchanged
                  </p>
                )}
              </td>
              {[
                run.recordsRead,
                run.insertedCount,
                run.updatedCount,
                run.rejectedCount,
              ].map((v, i) => (
                <td key={i} className="px-5 py-3 tabular-nums">
                  {number(v)}
                </td>
              ))}
              <td className="px-5 py-3 whitespace-nowrap">
                {time(run.completedAt)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {runs.length === 0 && (
        <p className="p-5 text-sm text-slate-500">No sync attempts recorded.</p>
      )}
    </div>
  );
}

function OperationalLogs({ snapshot }: { snapshot: SifSnapshot }) {
  const [service, setService] = useState("all");
  const [level, setLevel] = useState("all");
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState("events");
  const rows = snapshot.logs.filter(
    (row) =>
      (service === "all" || row.service === service) &&
      (level === "all" || row.level === level) &&
      `${row.message} ${row.route ?? ""}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle>Operational logs & sync history</CardTitle>
        <p className="text-sm text-slate-500">
          Structured events omit credentials, request bodies, and raw database
          errors. {snapshot.logRetention.scope}
        </p>
      </CardHeader>
      <div
        className="flex gap-4 border-b border-slate-200 px-5"
        role="tablist"
        aria-label="Operational log views"
      >
        {[
          ["events", "API & scheduler events"],
          ["sync", "NAV sync attempts"],
        ].map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`border-b-2 py-3 text-sm font-medium ${tab === id ? "border-primary-600 text-primary-700" : "border-transparent text-slate-500"}`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "sync" ? (
        <SyncRuns data={snapshot.sync} />
      ) : (
        <>
          <div className="flex flex-wrap gap-3 p-5">
            <select
              aria-label="Log service"
              value={service}
              onChange={(e) => setService(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="all">All services</option>
              <option value="api">API</option>
              <option value="database">Database</option>
              <option value="scheduler">Scheduler</option>
            </select>
            <select
              aria-label="Log level"
              value={level}
              onChange={(e) => setLevel(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="all">All levels</option>
              <option value="info">Info</option>
              <option value="warn">Warning</option>
              <option value="error">Error</option>
            </select>
            <input
              aria-label="Search operational logs"
              placeholder="Search message or route"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="min-w-48 flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="max-h-[480px] overflow-auto">
            <table className="w-full min-w-[700px] text-left text-sm">
              <thead className="sticky top-0 bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  {["Time (IST)", "Service", "Level", "Event", "Duration"].map(
                    (label) => (
                      <th key={label} className="px-5 py-3 font-medium">
                        {label}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td className="whitespace-nowrap px-5 py-3 text-xs">
                      {time(row.at)}
                    </td>
                    <td className="px-5 py-3 capitalize">{row.service}</td>
                    <td className="px-5 py-3">
                      <Badge value={row.level} />
                    </td>
                    <td className="max-w-xl break-words px-5 py-3 font-mono text-xs">
                      {row.message}
                    </td>
                    <td className="px-5 py-3 whitespace-nowrap text-slate-500">
                      {row.durationMs == null ? "—" : `${row.durationMs} ms`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length === 0 && (
              <p className="p-8 text-center text-sm text-slate-500">
                No events match these filters.
              </p>
            )}
          </div>
        </>
      )}
    </Card>
  );
}

export function SifOperationsPanel() {
  const query = useQuery({
    queryKey: ["sa", "sif-operations"],
    queryFn: superAdminApi.sifOperations,
    refetchInterval: 30000,
    retry: false,
  });
  const data = query.data?.snapshot;
  const apiStats = useMemo(() => {
    const requests =
      data?.logs.filter(
        (row) => row.service === "api" && row.statusCode != null,
      ) ?? [];
    return {
      requests: requests.length,
      errors: requests.filter((row) => row.statusCode! >= 500).length,
      latency: requests.length
        ? Math.round(
            requests.reduce((sum, row) => sum + (row.durationMs ?? 0), 0) /
              requests.length,
          )
        : null,
    };
  }, [data]);
  const jobs = data?.pipeline?.jobs ?? [];
  const schedulerStatus = !jobs.length
    ? "unknown"
    : jobs.some(
          (j) =>
            ["failed", "disabled", "missing", "unavailable"].includes(
              j.state,
            ) ||
            j.taskError ||
            j.data.issues.length ||
            j.data.freshness !== "fresh",
        )
      ? "attention"
      : jobs.some((j) => j.state === "running")
        ? "running"
        : jobs.every((j) => j.state === "succeeded")
          ? "healthy"
          : "pending";
  const freshness = !data?.sync?.datasets.length
    ? "unknown"
    : data.sync.datasets.some((d) => d.sourceFreshness === "stale")
      ? "stale"
      : data.sync.datasets.every((d) => d.sourceFreshness === "fresh")
        ? "fresh"
        : "unknown";
  return (
    <div className="min-w-0 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            SIF research backend
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            Auto-refreshes every 30 seconds · All times in IST · Last checked:{" "}
            {time(data?.checkedAt)}
          </p>
        </div>
        <Button
          variant="outline"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
        >
          <RefreshCw
            size={15}
            className={query.isFetching ? "animate-spin" : ""}
          />
          {query.isFetching ? "Checking…" : "Refresh checks"}
        </Button>
      </div>
      {query.isPending && (
        <p
          role="status"
          className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-600"
        >
          Checking SIF services, schedulers, and source data…
        </p>
      )}
      {(query.isError || (query.data && query.data.status !== "connected")) && (
        <div
          role="alert"
          className="flex gap-3 rounded-lg border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950"
        >
          <AlertTriangle className="shrink-0" size={20} />
          <div>
            <p className="font-semibold">SIF monitoring unavailable</p>
            <p className="mt-1">
              {query.data?.message ??
                "Monitoring could not be refreshed. Retry to check the connection."}
            </p>
            {query.isError && data && (
              <p className="mt-1 font-medium">
                The values below are from the last successful check.
              </p>
            )}
          </div>
        </div>
      )}
      {data && (
        <>
          <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[
              {
                title: "Research API",
                icon: Activity,
                status: data.api.status,
                detail: `Uptime: ${Math.floor(data.api.uptimeSeconds / 60)} minutes`,
              },
              {
                title: "Research database",
                icon: Database,
                status: data.database.status,
                detail:
                  data.database.latencyMs == null
                    ? "Connectivity check unavailable"
                    : `Query latency: ${data.database.latencyMs} ms`,
              },
              {
                title: "Schedulers",
                icon: Workflow,
                status: schedulerStatus,
                detail: `${jobs.length} jobs · ${data.schedulerMode.replaceAll("-", " ")}`,
              },
              {
                title: "Source freshness",
                icon: Clock3,
                status: freshness,
                detail: data.sync
                  ? `Limit: ${data.sync.sourceFreshness.thresholdMinutes} minutes per dataset`
                  : "Source check unavailable",
              },
            ].map((item) => (
              <Card key={item.title}>
                <CardContent className="space-y-4 pt-5">
                  <div className="flex items-center gap-2 text-sm font-medium text-slate-600">
                    <item.icon size={17} />
                    {item.title}
                  </div>
                  <Badge value={item.status} />
                  <p className="text-xs text-slate-500">{item.detail}</p>
                </CardContent>
              </Card>
            ))}
          </div>
          <div className="grid min-w-0 grid-cols-1 gap-5 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Database & connection pool</CardTitle>
              </CardHeader>
              <CardContent>
                <dl className="divide-y divide-slate-100 text-sm">
                  <Detail
                    label="Database connections"
                    value={number(data.database.connections)}
                  />
                  <Detail
                    label="Database size"
                    value={
                      data.database.storageBytes == null
                        ? "Unavailable"
                        : `${(data.database.storageBytes / 1024 / 1024).toFixed(1)} MB`
                    }
                  />
                  <Detail
                    label="API pool: total / idle / waiting"
                    value={
                      data.database.pool
                        ? `${number(data.database.pool.total)} / ${number(data.database.pool.idle)} / ${number(data.database.pool.waiting)}`
                        : "Unavailable"
                    }
                  />
                </dl>
                <p className="mt-3 text-xs text-slate-500">
                  Unavailable statistics may indicate limited monitoring grants;
                  they do not imply a database outage.
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>Recent API traffic</CardTitle>
              </CardHeader>
              <CardContent>
                <dl className="divide-y divide-slate-100 text-sm">
                  <Detail
                    label="Recorded requests"
                    value={number(apiStats.requests)}
                  />
                  <Detail
                    label="Server errors (5xx)"
                    value={number(apiStats.errors)}
                  />
                  <Detail
                    label="Average recorded response"
                    value={
                      apiStats.latency == null
                        ? "No requests recorded"
                        : `${apiStats.latency} ms`
                    }
                  />
                </dl>
                <p className="mt-3 text-xs text-slate-500">
                  Calculated from the retained event window, up to{" "}
                  {data.logRetention.capacity} events. Monitoring polls are
                  excluded.
                </p>
              </CardContent>
            </Card>
          </div>
          <section aria-labelledby="scheduler-heading">
            <h2
              id="scheduler-heading"
              className="mb-2 text-lg font-semibold text-slate-900"
            >
              Schedulers, sync & freshness
            </h2>
            <p className="mb-4 text-sm text-slate-500">
              Execution status and data freshness are checked separately. A
              successful run can still contain publisher or extraction issues.
            </p>
            {!data.pipeline ? (
              <p
                role="status"
                className="rounded-lg border border-amber-200 bg-amber-50 p-5 text-sm"
              >
                Scheduler checks are unavailable; this does not mean the jobs
                are healthy.
              </p>
            ) : (
              <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-3">
                {jobs.map((job) => (
                  <SchedulerCard key={job.id} job={job} />
                ))}
              </div>
            )}
          </section>
          <Card>
            <CardHeader>
              <CardTitle>Dataset sync & source freshness</CardTitle>
              <p className="text-sm text-slate-500">
                Last successful NAV import:{" "}
                {time(data.sync?.lastSuccessfulSync?.completedAt)}
              </p>
            </CardHeader>
            {!data.sync ? (
              <p className="px-5 pb-5 text-sm text-amber-800">
                Sync status is unavailable.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1000px] text-left text-sm">
                  <thead className="border-y border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
                    <tr>
                      {[
                        "Dataset",
                        "Source freshness",
                        "Check freshness",
                        "Source generated (IST)",
                        "Last checked (IST)",
                        "Last imported (IST)",
                        "Source / stored rows",
                      ].map((label) => (
                        <th key={label} className="px-5 py-3 font-medium">
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.sync.datasets.map((dataset) => (
                      <tr key={dataset.name}>
                        <td className="px-5 py-4 font-medium uppercase">
                          {dataset.name}
                        </td>
                        <td className="px-5 py-4">
                          <Badge value={dataset.sourceFreshness} />
                        </td>
                        <td className="px-5 py-4">
                          <Badge value={dataset.checkFreshness} />
                        </td>
                        <td className="px-5 py-4 whitespace-nowrap">
                          {time(dataset.sourceGeneratedAt)}
                        </td>
                        <td className="px-5 py-4 whitespace-nowrap">
                          {time(dataset.lastCheckedAt)}
                        </td>
                        <td className="px-5 py-4 whitespace-nowrap">
                          {time(dataset.lastSuccessfulImportAt)}
                        </td>
                        <td className="px-5 py-4 tabular-nums">
                          {number(dataset.sourceRows)} /{" "}
                          {number(dataset.databaseRows)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {data.sync.datasets.length === 0 && (
                  <p className="p-5 text-sm text-slate-500">
                    No dataset sync checks recorded.
                  </p>
                )}
              </div>
            )}
          </Card>
          <OperationalLogs snapshot={data} />
        </>
      )}
    </div>
  );
}
