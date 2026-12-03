import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { vbAdminApi, adminAuthApi } from "@/services/adminApi";
import { Button } from "@/components/ui/Button";
import { useAuthSettings } from "@/hooks/useAuthSettings";
import { Card, CardContent } from "@/components/ui/Card";

export function PrivacyRequestsPage() {
  const { mfaRequired } = useAuthSettings();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["vb", "privacy-requests"],
    queryFn: () => vbAdminApi.listPrivacyRequests({ page: 1, limit: 25 }),
  });

  const handleResolve = async (requestId: string) => {
    const password = window.prompt("Re-enter your admin password:");
    const totpCode = mfaRequired
      ? window.prompt("Enter your current 6-digit TOTP code:")
      : undefined;
    const notes = window.prompt("Enter resolution notes:");
    if (!password || (mfaRequired && !totpCode) || !notes) return;

    try {
      const { recentMfaProof } = await adminAuthApi.reauthenticate(
        password,
        totpCode ?? undefined,
      );
      await vbAdminApi.resolvePrivacyRequest(requestId, {
        resolution: "COMPLETED",
        notes,
        recentMfaProof,
      });
      toast.success("Privacy request resolved");
      queryClient.invalidateQueries({ queryKey: ["vb", "privacy-requests"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Resolution failed");
    }
  };

  const rows = query.data?.data ?? [];

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold text-slate-900">
        Privacy Requests
      </h1>
      <Card>
        <CardContent className="pt-6">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-xs uppercase text-slate-500 border-b">
                <tr>
                  <th className="py-2 pr-4">Type</th>
                  <th className="py-2 pr-4">Requested</th>
                  <th className="py-2 pr-4">Completed</th>
                  <th className="py-2 pr-4">Resolution</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map(
                  (r: {
                    requestId: string;
                    requestType: string;
                    requestedAt: string;
                    completedAt?: string | null;
                    sanitizedResolution?: string | null;
                  }) => (
                    <tr key={r.requestId}>
                      <td className="py-3 pr-4 font-medium">{r.requestType}</td>
                      <td className="py-3 pr-4 text-slate-500">
                        {new Date(r.requestedAt).toLocaleString()}
                      </td>
                      <td className="py-3 pr-4 text-slate-500">
                        {r.completedAt
                          ? new Date(r.completedAt).toLocaleString()
                          : "Pending"}
                      </td>
                      <td className="py-3 pr-4 text-slate-600">
                        {r.sanitizedResolution || "—"}
                      </td>
                      <td className="py-3">
                        {!r.completedAt && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleResolve(r.requestId)}
                          >
                            Resolve
                          </Button>
                        )}
                      </td>
                    </tr>
                  ),
                )}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500">
                      No privacy requests found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
