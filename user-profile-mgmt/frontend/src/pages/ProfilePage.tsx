import { useState } from "react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { useAuthSettings } from "@/hooks/useAuthSettings";
import { adminAuthApi } from "@/services/adminApi";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/Card";

export function ProfilePage() {
  const { admin, permissions } = useAuth();
  const { mfaRequired } = useAuthSettings();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await adminAuthApi.changePassword(
        currentPassword,
        newPassword,
        confirmPassword,
      );
      toast.success("Password changed. Please sign in again.");
      window.location.href = "/login";
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to change password",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <h1 className="text-2xl font-semibold text-slate-900">
        My Admin Profile
      </h1>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Account Details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div>
              <span className="text-slate-500">Full Name:</span>{" "}
              <span className="font-medium text-slate-900">
                {admin?.fullName}
              </span>
            </div>
            <div>
              <span className="text-slate-500">Role:</span>{" "}
              <span className="font-medium text-primary-700">{admin?.role}</span>
            </div>
            <div>
              <span className="text-slate-500">Email:</span>{" "}
              <span className="font-medium">{admin?.emailMasked}</span>
            </div>
            <div>
              <span className="text-slate-500">Mobile:</span>{" "}
              <span className="font-medium">{admin?.mobileMasked}</span>
            </div>
            {mfaRequired && (
              <div>
                <span className="text-slate-500">MFA Enrolled:</span>{" "}
                <span className="font-medium text-emerald-700">
                  {admin?.mfaEnrolled ? "Active (TOTP)" : "Not Enrolled"}
                </span>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Change Password</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleChangePassword} className="space-y-3">
              <Input
                label="Current Password"
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
              />
              <Input
                label="New Password (min 12 chars)"
                type="password"
                required
                minLength={12}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
              <Input
                label="Confirm New Password"
                type="password"
                required
                minLength={12}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
              <Button type="submit" disabled={saving}>
                {saving ? "Updating..." : "Update Password"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Effective Permissions</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex flex-wrap gap-2">
            {permissions.map((p) => (
              <span
                key={p.code}
                className={`px-2.5 py-1 rounded-md text-xs font-medium border ${
                  p.allowed
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : "bg-red-50 text-red-700 border-red-200 line-through"
                }`}
              >
                {p.code} ({p.source})
              </span>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
