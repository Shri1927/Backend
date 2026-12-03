import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { superAdminApi } from "@/services/adminApi";
import { Button } from "@/components/ui/Button";
import { Card, CardContent } from "@/components/ui/Card";

export function AuditLogsPage() {
  const [page, setPage] = useState(1);
  const [action, setAction] = useState("");

  const query = useQuery({
    queryKey: ["sa", "audit-logs", page, action],
    queryFn: () =>
      superAdminApi.auditLogs({
        page,
        limit: 25,
        action: action || undefined,
      }),
  });

  const rows = query.data?.data ?? [];
  const pagination = query.data?.pagination;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold text-slate-900">Audit Logs</h1>
        <input
          className="h-9 rounded-md border border-slate-300 bg-white px-3 text-sm"
          placeholder="Filter by exact action..."
          value={action}
          onChange={(e) => {
            setAction(e.target.value);
            setPage(1);
          }}
        />
      </div>

      <Card>
        <CardContent className="pt-6">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-xs uppercase text-slate-500 border-b">
                <tr>
                  <th className="py-2 pr-4">Timestamp</th>
                  <th className="py-2 pr-4">Action</th>
                  <th className="py-2 pr-4">Actor ID</th>
                  <th className="py-2 pr-4">Target ID</th>
                  <th className="py-2">Request ID</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((a: {
                  eventId: string;
                  occurredAt: string;
                  action: string;
                  actorId?: string | null;
                  targetId?: string | null;
                  requestId: string;
                }) => (
                  <tr key={a.eventId}>
                    <td className="py-2.5 pr-4 text-xs text-slate-500">
                      {new Date(a.occurredAt).toLocaleString()}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-xs font-medium">{a.action}</td>
                    <td className="py-2.5 pr-4 font-mono text-xs text-slate-600">
                      {a.actorId || "—"}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-xs text-slate-600">
                      {a.targetId || "—"}
                    </td>
                    <td className="py-2.5 font-mono text-xs text-slate-400">{a.requestId}</td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500">
                      No audit events found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {pagination && (
            <div className="flex items-center justify-between pt-4 text-sm text-slate-600">
              <span>
                Page {pagination.page} of {pagination.totalPages}
              </span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= pagination.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

