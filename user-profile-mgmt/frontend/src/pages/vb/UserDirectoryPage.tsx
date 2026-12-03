import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Search, Users } from "lucide-react";
import { vbAdminApi } from "@/services/adminApi";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Card, CardContent } from "@/components/ui/Card";

interface UserRow {
  userId: string;
  userCode: string;
  fullName: string;
  panNumberMasked: string;
  mobileMasked: string;
  emailMasked: string;
  registeredAt: string;
  lastLoginAt?: string | null;
  platforms: string[];
}

export function UserDirectoryPage() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [platform, setPlatform] = useState("");
  const [sensitiveField, setSensitiveField] = useState<
    "pan" | "mobile" | "email"
  >("pan");
  const [sensitiveValue, setSensitiveValue] = useState("");
  const [sensitiveResults, setSensitiveResults] = useState<UserRow[] | null>(
    null,
  );

  const directoryQuery = useQuery({
    queryKey: ["vb", "users", page, search, platform],
    queryFn: () =>
      vbAdminApi.listUsers({
        page,
        limit: 25,
        search: search || undefined,
        platform: platform || undefined,
      }),
    enabled: sensitiveResults === null,
  });

  const handleSensitiveSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sensitiveValue.trim()) {
      setSensitiveResults(null);
      return;
    }
    try {
      const res = await vbAdminApi.searchUsers(
        sensitiveField,
        sensitiveValue.trim(),
      );
      setSensitiveResults(res.data);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Exact search failed");
    }
  };

  const rows: UserRow[] = sensitiveResults ?? directoryQuery.data?.data ?? [];
  const pagination = directoryQuery.data?.pagination;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">
            User directory
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Find registered users and manage their account information.
          </p>
        </div>
      </div>

      <Card>
        <div className="flex items-center gap-2 border-b border-slate-200 px-5 py-4 text-sm font-medium">
          <Users size={17} className="text-slate-500" />
          Users
          {pagination && (
            <span className="ml-1 rounded bg-slate-100 px-2 py-0.5 text-xs font-normal text-slate-600">
              {pagination.totalRecords.toLocaleString()}
            </span>
          )}
        </div>
        <CardContent className="pt-6 space-y-4">
          <div className="grid min-w-0 gap-4 lg:grid-cols-2 2xl:grid-cols-[1fr_180px_1.4fr]">
            <Input
              label="Search by name or user code"
              placeholder="Search users"
              value={search}
              onChange={(e) => {
                setSensitiveResults(null);
                setSearch(e.target.value);
                setPage(1);
              }}
            />
            <div>
              <label
                htmlFor="platform-filter"
                className="mb-1.5 block text-xs font-medium text-slate-700"
              >
                Platform
              </label>
              <select
                id="platform-filter"
                className="w-full h-10 rounded-md border border-slate-300 bg-white px-3 text-sm"
                value={platform}
                onChange={(e) => {
                  setSensitiveResults(null);
                  setPlatform(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All Platforms</option>
                <option value="ANDROID">Android</option>
                <option value="IOS">iOS</option>
              </select>
            </div>
            <form
              onSubmit={handleSensitiveSearch}
              className="flex items-end gap-2"
            >
              <div className="min-w-0 flex-1">
                <label
                  htmlFor="exact-identifier"
                  className="mb-1.5 block text-xs font-medium text-slate-700"
                >
                  Exact identifier search
                </label>
                <div className="flex gap-1">
                  <select
                    aria-label="Identifier type"
                    className="h-10 rounded-md border border-slate-300 bg-white px-2 text-xs"
                    value={sensitiveField}
                    onChange={(e) =>
                      setSensitiveField(
                        e.target.value as "pan" | "mobile" | "email",
                      )
                    }
                  >
                    <option value="pan">PAN</option>
                    <option value="mobile">Mobile</option>
                    <option value="email">Email</option>
                  </select>
                  <input
                    id="exact-identifier"
                    className="h-10 min-w-0 flex-1 rounded border border-slate-300 px-3 text-sm"
                    placeholder="Exact value..."
                    value={sensitiveValue}
                    onChange={(e) => setSensitiveValue(e.target.value)}
                  />
                </div>
              </div>
              <Button
                type="submit"
                size="sm"
                className="h-10"
                aria-label="Run exact identifier search"
              >
                <Search className="h-4 w-4" />
              </Button>
              {sensitiveResults !== null && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-10"
                  onClick={() => {
                    setSensitiveResults(null);
                    setSensitiveValue("");
                  }}
                >
                  Clear
                </Button>
              )}
            </form>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-xs uppercase text-slate-500 border-b">
                <tr>
                  <th className="py-3 pr-4">User Code</th>
                  <th className="py-3 pr-4">Full Name</th>
                  <th className="py-3 pr-4">Masked PAN</th>
                  <th className="py-3 pr-4">Mobile</th>
                  <th className="py-3 pr-4">Email</th>
                  <th className="py-3 pr-4">Platforms</th>
                  <th className="py-3 pr-4">Registered</th>
                  <th className="py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((u) => (
                  <tr key={u.userId} className="hover:bg-slate-50">
                    <td className="py-3 pr-4 font-mono text-xs">
                      {u.userCode}
                    </td>
                    <td className="py-3 pr-4 font-medium text-slate-900">
                      {u.fullName}
                    </td>
                    <td className="py-3 pr-4 font-mono text-xs">
                      {u.panNumberMasked}
                    </td>
                    <td className="py-3 pr-4 text-slate-600">
                      {u.mobileMasked}
                    </td>
                    <td className="py-3 pr-4 text-slate-600">
                      {u.emailMasked}
                    </td>
                    <td className="py-3 pr-4 text-xs">
                      {u.platforms.join(", ") || "—"}
                    </td>
                    <td className="py-3 pr-4 text-slate-500">
                      {new Date(u.registeredAt).toLocaleDateString()}
                    </td>
                    <td className="py-3">
                      <Link
                        to={`/users/${u.userId}`}
                        className="text-primary-600 hover:underline font-medium text-xs"
                      >
                        View
                      </Link>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500">
                      {directoryQuery.isLoading && sensitiveResults === null ? (
                        "Loading users..."
                      ) : directoryQuery.isError &&
                        sensitiveResults === null ? (
                        <>
                          <span>Unable to load users.</span>
                          <button
                            className="ml-2 text-primary-600 hover:underline"
                            onClick={() => directoryQuery.refetch()}
                          >
                            Retry
                          </button>
                        </>
                      ) : (
                        "No matching users found."
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {pagination && sensitiveResults === null && (
            <div className="flex items-center justify-between pt-2 text-sm text-slate-600">
              <span>
                Page {pagination.page} of {pagination.totalPages} (
                {pagination.totalRecords} total)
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
