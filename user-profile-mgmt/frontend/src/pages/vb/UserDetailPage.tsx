import { useState } from "react";
import { useParams, Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { vbAdminApi } from "@/services/adminApi";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/Card";

export function UserDetailPage() {
  const { id = "" } = useParams();
  const queryClient = useQueryClient();
  const [fullName, setFullName] = useState("");
  const [reason, setReason] = useState("");
  const [editing, setEditing] = useState(false);

  const userQuery = useQuery({
    queryKey: ["vb", "user", id],
    queryFn: () => vbAdminApi.getUser(id),
    enabled: Boolean(id),
  });

  const devicesQuery = useQuery({
    queryKey: ["vb", "user-devices", id],
    queryFn: () => vbAdminApi.userDevices(id),
    enabled: Boolean(id),
  });

  const loginsQuery = useQuery({
    queryKey: ["vb", "user-logins", id],
    queryFn: () => vbAdminApi.userLoginHistory(id),
    enabled: Boolean(id),
  });

  const historyQuery = useQuery({
    queryKey: ["vb", "user-history", id],
    queryFn: () => vbAdminApi.userProfileHistory(id),
    enabled: Boolean(id),
  });

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await vbAdminApi.updateUser(id, fullName, reason);
      toast.success("Profile updated");
      setEditing(false);
      setReason("");
      queryClient.invalidateQueries({ queryKey: ["vb", "user", id] });
      queryClient.invalidateQueries({ queryKey: ["vb", "user-history", id] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    }
  };

  const u = userQuery.data;
  if (userQuery.isLoading) return <div className="text-sm text-slate-500">Loading user...</div>;
  if (!u) return <div className="text-sm text-red-600">User not found.</div>;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <Link to="/users" className="text-xs text-primary-600 hover:underline">
            ← Back to Directory
          </Link>
          <h1 className="text-2xl font-semibold text-slate-900 mt-1">
            {u.fullName} <span className="font-mono text-sm text-slate-500">({u.userCode})</span>
          </h1>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setFullName(u.fullName);
            setEditing((v) => !v);
          }}
        >
          {editing ? "Cancel Edit" : "Edit Name"}
        </Button>
      </div>

      {editing && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Authorized Profile Name Correction</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleUpdate} className="grid gap-4 md:grid-cols-3 items-end">
              <Input
                label="Full Name"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
              />
              <Input
                label="Audit Reason"
                required
                minLength={3}
                placeholder="Reason for update"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
              <Button type="submit">Save Change</Button>
            </form>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Personal & Contact Information</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div><span className="text-slate-500">Masked PAN:</span> <span className="font-mono">{u.panNumberMasked || "—"}</span></div>
            <div><span className="text-slate-500">DOB:</span> {u.dateOfBirth || "Restricted"}</div>
            <div><span className="text-slate-500">Mobile:</span> {u.mobileNumber}</div>
            <div><span className="text-slate-500">Email:</span> {u.emailAddress}</div>
            <div><span className="text-slate-500">Registered:</span> {new Date(u.registeredAt).toLocaleString()}</div>
            <div><span className="text-slate-500">Last Login:</span> {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : "—"}</div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Devices</CardTitle>
          </CardHeader>
          <CardContent>
            {devicesQuery.data && devicesQuery.data.length > 0 ? (
              <ul className="space-y-2 text-sm">
                {devicesQuery.data.map((d: { deviceId: string; platform: string; appVersion?: string; lastSeenAt: string }) => (
                  <li key={d.deviceId} className="flex justify-between border-b pb-1">
                    <span>{d.platform} {d.appVersion ? `v${d.appVersion}` : ""}</span>
                    <span className="text-slate-500 text-xs">{new Date(d.lastSeenAt).toLocaleDateString()}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">No devices recorded.</p>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Login History</CardTitle>
          </CardHeader>
          <CardContent>
            {loginsQuery.data && loginsQuery.data.length > 0 ? (
              <ul className="space-y-2 text-sm">
                {loginsQuery.data.map((l: { occurredAt: string; method: string; success: boolean }, i: number) => (
                  <li key={i} className="flex justify-between border-b pb-1">
                    <span>{l.method} — {l.success ? "Success" : "Failed"}</span>
                    <span className="text-slate-500 text-xs">{new Date(l.occurredAt).toLocaleString()}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">No login history.</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Profile Change History</CardTitle>
          </CardHeader>
          <CardContent>
            {historyQuery.data && historyQuery.data.length > 0 ? (
              <ul className="space-y-2 text-sm">
                {historyQuery.data.map((h: { fieldName: string; oldValueMasked?: string; newValueMasked?: string; changedAt: string }, i: number) => (
                  <li key={i} className="flex justify-between border-b pb-1">
                    <span>{h.fieldName}: {h.oldValueMasked} → {h.newValueMasked}</span>
                    <span className="text-slate-500 text-xs">{new Date(h.changedAt).toLocaleDateString()}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">No profile changes recorded.</p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

