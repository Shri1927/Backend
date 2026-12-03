import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { superAdminApi } from "@/services/adminApi";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/Card";

const DELEGABLE_PERMISSIONS = [
  "users.view",
  "users.edit",
  "users.search_pan",
  "users.search_contact",
  "users.contact.view",
  "users.dob.view",
  "users.export",
  "users.history.view",
  "users.devices.view",
  "users.login_history.view",
  "users.usage.view",
  "analytics.view",
  "reports.download",
  "support.manage",
  "privacy.manage",
];

export function PermissionsPage() {
  const queryClient = useQueryClient();
  const [selectedAdminId, setSelectedAdminId] = useState("");
  const [draft, setDraft] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  const adminsQuery = useQuery({
    queryKey: ["sa", "admins"],
    queryFn: () => superAdminApi.listAdmins(1, 25),
  });

  const permsQuery = useQuery({
    queryKey: ["sa", "admin-perms", selectedAdminId],
    queryFn: async () => {
      const list = await superAdminApi.getAdminPermissions(selectedAdminId);
      const map: Record<string, boolean> = {};
      for (const p of list) map[p.code] = p.allowed;
      setDraft(map);
      return list;
    },
    enabled: Boolean(selectedAdminId),
  });

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAdminId || !reason.trim()) return;
    setSaving(true);
    try {
      const overrides = DELEGABLE_PERMISSIONS.map((code) => ({
        code,
        allowed: Boolean(draft[code]),
      }));
      await superAdminApi.replaceAdminPermissions(selectedAdminId, overrides, reason.trim());
      toast.success("Permissions updated and live sessions invalidated.");
      setReason("");
      queryClient.invalidateQueries({ queryKey: ["sa", "admin-perms", selectedAdminId] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update permissions");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <h1 className="text-2xl font-semibold text-slate-900">VB Admin Permissions</h1>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Select VB Admin</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <select
            className="w-full h-10 rounded-md border border-slate-300 bg-white px-3 text-sm"
            value={selectedAdminId}
            onChange={(e) => setSelectedAdminId(e.target.value)}
          >
            <option value="">Choose a VB Administrator...</option>
            {(adminsQuery.data?.data ?? []).map((a) => (
              <option key={a.adminId} value={a.adminId}>
                {a.fullName} ({a.emailMasked})
              </option>
            ))}
          </select>

          {selectedAdminId && !permsQuery.isLoading && (
            <form onSubmit={handleSave} className="space-y-4 pt-2">
              <div className="grid gap-2 sm:grid-cols-2">
                {DELEGABLE_PERMISSIONS.map((code) => (
                  <label
                    key={code}
                    className="flex items-center gap-2 rounded-md border border-slate-200 px-3 py-2 text-sm cursor-pointer hover:bg-slate-50"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(draft[code])}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, [code]: e.target.checked }))
                      }
                    />
                    <span className="font-mono text-xs">{code}</span>
                  </label>
                ))}
              </div>

              <input
                className="w-full h-10 rounded-md border border-slate-300 px-3 text-sm"
                placeholder="Audit reason for permission change (min 3 chars)"
                required
                minLength={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />

              <Button type="submit" disabled={saving}>
                {saving ? "Saving..." : "Save Permission Overrides"}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

