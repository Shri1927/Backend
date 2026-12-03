import { useQuery } from "@tanstack/react-query";
import { superAdminApi } from "@/services/adminApi";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/Card";
import { useState } from "react";
import { SifOperationsPanel } from "./SifOperationsPanel";

export function SystemHealthPage() {
  const [tab, setTab] = useState("sif");
  return (
    <div className="min-w-0 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">
          System health & operations
        </h1>
        <p className="mt-2 text-sm text-slate-500">
          Monitor the research platform and identity services from your
          superadmin account.
        </p>
      </div>
      <div
        className="flex gap-5 border-b border-slate-200"
        role="tablist"
        aria-label="System monitoring scope"
      >
        {[
          ["sif", "SIF backend & schedulers"],
          ["identity", "Identity services"],
        ].map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`border-b-2 pb-3 text-sm font-medium ${tab === id ? "border-primary-600 text-primary-700" : "border-transparent text-slate-500"}`}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "sif" ? <SifOperationsPanel /> : <IdentityServices />}
    </div>
  );
}

function IdentityServices() {
  const healthQuery = useQuery({
    queryKey: ["sa", "health"],
    queryFn: superAdminApi.systemHealth,
  });
  const dbQuery = useQuery({
    queryKey: ["sa", "db"],
    queryFn: superAdminApi.systemDatabase,
  });
  const redisQuery = useQuery({
    queryKey: ["sa", "redis"],
    queryFn: superAdminApi.systemRedis,
  });
  const emailQuery = useQuery({
    queryKey: ["sa", "email"],
    queryFn: superAdminApi.systemEmail,
  });

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold text-slate-900">
        System Health & Telemetry
      </h1>

      <div className="grid gap-4 md:grid-cols-4">
        {(healthQuery.data ?? []).map(
          (s: {
            service: string;
            operational: boolean;
            latencyMs?: number;
          }) => (
            <Card key={s.service}>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm uppercase text-slate-500">
                  {s.service}
                </CardTitle>
              </CardHeader>
              <CardContent className="flex items-center justify-between">
                <span
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold ${
                    s.operational
                      ? "bg-emerald-100 text-emerald-700"
                      : "bg-red-100 text-red-700"
                  }`}
                >
                  {s.operational ? "Operational" : "Degraded"}
                </span>
                <span className="text-sm text-slate-500">
                  {s.latencyMs !== null && s.latencyMs !== undefined
                    ? `${s.latencyMs} ms`
                    : "—"}
                </span>
              </CardContent>
            </Card>
          ),
        )}
      </div>

      <div className="grid gap-6 md:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">PostgreSQL</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div>
              Active Connections: {dbQuery.data?.activeConnections ?? "—"}
            </div>
            <div>
              Storage Size:{" "}
              {dbQuery.data
                ? `${(dbQuery.data.storageBytes / (1024 * 1024)).toFixed(2)} MB`
                : "—"}
            </div>
            <div>Latency: {dbQuery.data?.latencyMs ?? "—"} ms</div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Redis</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div>
              Used Memory:{" "}
              {redisQuery.data
                ? `${(redisQuery.data.usedMemoryBytes / (1024 * 1024)).toFixed(2)} MB`
                : "—"}
            </div>
            <div>Latency: {redisQuery.data?.latencyMs ?? "—"} ms</div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">SMTP Email OTP Delivery</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div>
              SMTP Connection:{" "}
              <span
                className={
                  emailQuery.data?.smtpOperational
                    ? "text-emerald-700 font-medium"
                    : "text-red-700 font-medium"
                }
              >
                {emailQuery.data
                  ? emailQuery.data.smtpOperational
                    ? "Healthy"
                    : "Unavailable"
                  : "—"}
              </span>
            </div>
            <div>
              Total OTP Requests: {emailQuery.data?.totalRequests ?? "—"}
            </div>
            <div>Accepted by SMTP: {emailQuery.data?.acceptedCount ?? "—"}</div>
            <div>Failed Requests: {emailQuery.data?.failedCount ?? "—"}</div>
            <div>Verified OTPs: {emailQuery.data?.verifiedCount ?? "—"}</div>
            <div>
              Failed Attempts:{" "}
              {emailQuery.data?.failedVerificationAttempts ?? "—"}
            </div>
            <div>
              Expired Challenges: {emailQuery.data?.expiredCount ?? "—"}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
