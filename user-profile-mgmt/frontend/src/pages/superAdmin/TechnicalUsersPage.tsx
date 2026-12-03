import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { superAdminApi } from "@/services/adminApi";
import { Card, CardContent } from "@/components/ui/Card";

export function TechnicalUsersPage() {
  const [userCode, setUserCode] = useState("");
  const query = useQuery({
    queryKey: ["sa", "tech-users", userCode],
    queryFn: () =>
      superAdminApi.listTechnicalUsers({
        page: 1,
        limit: 25,
        userCode: userCode || undefined,
      }),
  });

  const rows = query.data?.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold text-slate-900">Restricted Technical Directory</h1>
        <input
          className="h-9 rounded-md border border-slate-300 bg-white px-3 text-sm"
          placeholder="Filter by User Code..."
          value={userCode}
          onChange={(e) => setUserCode(e.target.value)}
        />
      </div>

      <Card>
        <CardContent className="pt-6">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-xs uppercase text-slate-500 border-b">
                <tr>
                  <th className="py-2 pr-4">User Code</th>
                  <th className="py-2 pr-4">Masked PAN</th>
                  <th className="py-2 pr-4">Masked Mobile</th>
                  <th className="py-2 pr-4">Platforms</th>
                  <th className="py-2">Registered</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((u: {
                  userId: string;
                  userCode: string;
                  panNumberMasked: string;
                  mobileMasked: string;
                  platforms: string[];
                  registeredAt: string;
                }) => (
                  <tr key={u.userId}>
                    <td className="py-3 pr-4 font-mono text-xs">{u.userCode}</td>
                    <td className="py-3 pr-4 font-mono text-xs">{u.panNumberMasked}</td>
                    <td className="py-3 pr-4 text-slate-600">{u.mobileMasked}</td>
                    <td className="py-3 pr-4 text-xs">{u.platforms.join(", ") || "—"}</td>
                    <td className="py-3 text-slate-500">
                      {new Date(u.registeredAt).toLocaleDateString()}
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500">
                      No records found.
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

