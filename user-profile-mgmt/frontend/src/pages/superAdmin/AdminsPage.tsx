import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { superAdminApi } from "@/services/adminApi";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/Card";

export function AdminsPage() {
  const queryClient = useQueryClient();
  const [fullName, setFullName] = useState("");
  const [emailAddress, setEmailAddress] = useState("");
  const [mobileNumber, setMobileNumber] = useState("");
  const [creating, setCreating] = useState(false);

  const adminsQuery = useQuery({
    queryKey: ["sa", "admins"],
    queryFn: () => superAdminApi.listAdmins(1, 25),
  });

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      await superAdminApi.createAdmin({ fullName, emailAddress, mobileNumber });
      toast.success("VB Admin provisioned and invitation email dispatched.");
      setFullName("");
      setEmailAddress("");
      setMobileNumber("");
      queryClient.invalidateQueries({ queryKey: ["sa", "admins"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to provision admin");
    } finally {
      setCreating(false);
    }
  };

  const admins = adminsQuery.data?.data ?? [];

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold text-slate-900">VB Administrators</h1>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Provision New VB Admin (Single-Use Invitation)</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreate} className="grid gap-4 md:grid-cols-4 items-end">
            <Input
              label="Full Name"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Admin Name"
            />
            <Input
              label="Email Address"
              type="email"
              required
              value={emailAddress}
              onChange={(e) => setEmailAddress(e.target.value)}
              placeholder="vb@example.com"
            />
            <Input
              label="Mobile Number"
              required
              value={mobileNumber}
              onChange={(e) => setMobileNumber(e.target.value)}
              placeholder="+919876543210"
            />
            <Button type="submit" disabled={creating}>
              {creating ? "Sending Invite..." : "Send Invitation"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Provisioned VB Admins</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-xs uppercase text-slate-500 border-b">
                <tr>
                  <th className="py-2 pr-4">Name</th>
                  <th className="py-2 pr-4">Masked Email</th>
                  <th className="py-2 pr-4">Masked Mobile</th>
                  <th className="py-2 pr-4">MFA</th>
                  <th className="py-2">Last Login</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {admins.map((a) => (
                  <tr key={a.adminId}>
                    <td className="py-3 pr-4 font-medium">{a.fullName}</td>
                    <td className="py-3 pr-4 text-slate-600">{a.emailMasked}</td>
                    <td className="py-3 pr-4 text-slate-600">{a.mobileMasked}</td>
                    <td className="py-3 pr-4">
                      <span
                        className={`px-2 py-0.5 rounded text-xs font-medium ${
                          a.mfaEnrolled
                            ? "bg-emerald-100 text-emerald-700"
                            : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {a.mfaEnrolled ? "Enrolled" : "Pending"}
                      </span>
                    </td>
                    <td className="py-3 text-slate-500">
                      {a.lastLoginAt ? new Date(a.lastLoginAt).toLocaleString() : "Never"}
                    </td>
                  </tr>
                ))}
                {admins.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500">
                      No VB Admins provisioned yet.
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

