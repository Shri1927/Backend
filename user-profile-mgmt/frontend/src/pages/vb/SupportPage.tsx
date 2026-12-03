import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { vbAdminApi } from "@/services/adminApi";
import { Button } from "@/components/ui/Button";
import { Card, CardContent } from "@/components/ui/Card";

export function SupportPage() {
  const queryClient = useQueryClient();
  const supportQuery = useQuery({
    queryKey: ["vb", "support"],
    queryFn: () => vbAdminApi.listSupport({ page: 1, limit: 25 }),
  });

  const handleResolve = async (supportId: string) => {
    const notes = window.prompt("Enter resolution notes:");
    if (!notes) return;
    try {
      await vbAdminApi.updateSupport(supportId, { resolutionNotes: notes, resolved: true });
      toast.success("Support record resolved");
      queryClient.invalidateQueries({ queryKey: ["vb", "support"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update support record");
    }
  };

  const rows = supportQuery.data?.data ?? [];

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold text-slate-900">User Support Records</h1>

      <Card>
        <CardContent className="pt-6">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-xs uppercase text-slate-500 border-b">
                <tr>
                  <th className="py-2 pr-4">Category</th>
                  <th className="py-2 pr-4">Description</th>
                  <th className="py-2 pr-4">Created</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r: {
                  supportId: string;
                  category: string;
                  description: string;
                  createdAt: string;
                  resolvedAt?: string | null;
                }) => (
                  <tr key={r.supportId}>
                    <td className="py-3 pr-4 font-medium">{r.category}</td>
                    <td className="py-3 pr-4 text-slate-600 max-w-md truncate">{r.description}</td>
                    <td className="py-3 pr-4 text-slate-500">
                      {new Date(r.createdAt).toLocaleDateString()}
                    </td>
                    <td className="py-3 pr-4">
                      <span
                        className={`px-2 py-0.5 rounded text-xs font-medium ${
                          r.resolvedAt
                            ? "bg-emerald-100 text-emerald-700"
                            : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {r.resolvedAt ? "Resolved" : "Open"}
                      </span>
                    </td>
                    <td className="py-3">
                      {!r.resolvedAt && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleResolve(r.supportId)}
                        >
                          Resolve
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500">
                      No support records found.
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

