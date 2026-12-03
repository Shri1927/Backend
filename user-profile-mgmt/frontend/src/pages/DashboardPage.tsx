import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";
import {
  ArrowUpRight,
  Users,
  UserPlus,
  CalendarDays,
  Activity,
  ShieldCheck,
  KeyRound,
  Mail,
  CheckCircle2,
  Clock3,
  UserCog,
  BarChart3,
  LifeBuoy,
  ScrollText,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { vbAdminApi, superAdminApi } from "@/services/adminApi";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/Card";

function MetricCard({
  title,
  value,
  icon: Icon,
  loading = false,
}: {
  title: string;
  value: string | number;
  icon: LucideIcon;
  loading?: boolean;
}) {
  return (
    <Card className="min-w-0">
      <CardContent className="pt-5">
        <div className="mb-5 flex items-start justify-between gap-3">
          <span className="text-xs text-slate-600">{title}</span>
          <Icon
            size={17}
            className="shrink-0 text-slate-400"
            strokeWidth={1.6}
          />
        </div>
        <div
          className={
            loading
              ? "h-9 w-20 animate-pulse rounded bg-slate-100"
              : "text-[28px] font-normal leading-9 tracking-tight text-slate-900"
          }
          aria-label={loading ? `${title}: loading` : undefined}
        >
          {!loading &&
            (typeof value === "number" ? value.toLocaleString() : value)}
        </div>
      </CardContent>
    </Card>
  );
}

export function DashboardPage() {
  const { admin } = useAuth();
  const isSuperAdmin = admin?.role === "SUPER_ADMIN";
  const nowIso = new Date().toISOString();
  const thirtyDaysAgoIso = new Date(
    Date.now() - 30 * 24 * 60 * 60 * 1000,
  ).toISOString();
  const vbSummary = useQuery({
    queryKey: ["vb", "dashboard-summary"],
    queryFn: vbAdminApi.dashboardSummary,
    enabled: !isSuperAdmin,
  });
  const vbTrends = useQuery({
    queryKey: ["vb", "registration-trends"],
    queryFn: () =>
      vbAdminApi.registrationTrends(thirtyDaysAgoIso, nowIso, "day"),
    enabled: !isSuperAdmin,
  });
  const vbRecent = useQuery({
    queryKey: ["vb", "recent-users"],
    queryFn: () => vbAdminApi.recentUsers(5),
    enabled: !isSuperAdmin,
  });
  const saSummary = useQuery({
    queryKey: ["sa", "dashboard-summary"],
    queryFn: superAdminApi.dashboardSummary,
    enabled: isSuperAdmin,
  });
  const saAuth = useQuery({
    queryKey: ["sa", "dashboard-auth"],
    queryFn: superAdminApi.dashboardAuth,
    enabled: isSuperAdmin,
  });
  const d = vbSummary.data;
  const s = saSummary.data;
  const a = saAuth.data;
  const activeQueries = isSuperAdmin
    ? [saSummary, saAuth]
    : [vbSummary, vbTrends, vbRecent];
  const hasError = activeQueries.some((query) => query.isError);
  const quickLinks = isSuperAdmin
    ? [
        {
          name: "Manage administrators",
          description: "Invitations and administrator access",
          href: "/super-admin/admins",
          icon: UserCog,
        },
        {
          name: "System health",
          description: "API, database, and email diagnostics",
          href: "/super-admin/health",
          icon: Activity,
        },
        {
          name: "Audit logs",
          description: "Review security and account activity",
          href: "/super-admin/audit-logs",
          icon: ScrollText,
        },
      ]
    : [
        {
          name: "Explore user directory",
          description: "Find users and review their profiles",
          href: "/users",
          icon: Users,
        },
        {
          name: "View user analytics",
          description: "Understand registrations and activity",
          href: "/analytics",
          icon: BarChart3,
        },
        {
          name: "Manage support requests",
          description: "Review and resolve user issues",
          href: "/support",
          icon: LifeBuoy,
        },
      ];

  return (
    <div className="space-y-6">
      <div>
        <p className="mb-2 text-xs text-slate-500">USER PROFILE MANAGEMENT</p>
        <h1>{isSuperAdmin ? "Technical overview" : "Overview"}</h1>
        <p className="mt-2 text-sm text-slate-600">
          {isSuperAdmin
            ? "Monitor authentication, administrator access, and platform operations."
            : "A view of your users, registrations, and account activity."}
        </p>
      </div>
      {hasError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          <span>Some overview data could not be loaded.</span>
          <button
            className="font-medium underline underline-offset-4"
            onClick={() =>
              activeQueries.forEach((query) => void query.refetch())
            }
          >
            Try again
          </button>
        </div>
      )}
      <div
        className={
          isSuperAdmin
            ? "grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
            : "grid gap-4 sm:grid-cols-2 xl:grid-cols-5"
        }
      >
        {isSuperAdmin ? (
          <>
            <MetricCard
              title="Registered clients"
              value={s?.userCount ?? "—"}
              icon={Users}
              loading={saSummary.isLoading}
            />
            <MetricCard
              title="VB administrators"
              value={s?.adminCount ?? "—"}
              icon={UserCog}
              loading={saSummary.isLoading}
            />
            <MetricCard
              title="Active sessions"
              value={s?.activeSessionCount ?? "—"}
              icon={Activity}
              loading={saSummary.isLoading}
            />
            <MetricCard
              title="API uptime"
              value={s ? `${Math.floor(s.uptimeSeconds / 60)} min` : "—"}
              icon={Clock3}
              loading={saSummary.isLoading}
            />
          </>
        ) : (
          <>
            <MetricCard
              title="Registered users"
              value={d?.registeredUsers ?? "—"}
              icon={Users}
              loading={vbSummary.isLoading}
            />
            <MetricCard
              title="Registrations today"
              value={d?.registrationsToday ?? "—"}
              icon={UserPlus}
              loading={vbSummary.isLoading}
            />
            <MetricCard
              title="Registrations this month"
              value={d?.registrationsThisMonth ?? "—"}
              icon={CalendarDays}
              loading={vbSummary.isLoading}
            />
            <MetricCard
              title="Daily active users"
              value={d?.dailyUniqueUsers ?? "—"}
              icon={Activity}
              loading={vbSummary.isLoading}
            />
            <MetricCard
              title="Monthly active users"
              value={d?.monthlyUniqueUsers ?? "—"}
              icon={Users}
              loading={vbSummary.isLoading}
            />
          </>
        )}
      </div>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)]">
        <div className="min-w-0 space-y-5">
          {isSuperAdmin ? (
            <Card>
              <CardHeader className="border-b border-slate-200">
                <CardTitle>Authentication activity</CardTitle>
                <CardDescription>
                  Login and email verification events reported by the backend.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-px bg-slate-200 p-0 sm:grid-cols-2">
                {[
                  {
                    title: "Successful logins",
                    value: a?.successfulLogins,
                    icon: ShieldCheck,
                  },
                  {
                    title: "Failed logins",
                    value: a?.failedLogins,
                    icon: KeyRound,
                  },
                  { title: "Email codes sent", value: a?.otpSent, icon: Mail },
                  {
                    title: "Email codes verified",
                    value: a?.otpVerified,
                    icon: CheckCircle2,
                  },
                ].map((item) => (
                  <div key={item.title} className="bg-white p-5">
                    <div className="flex items-center gap-2 text-xs text-slate-600">
                      <item.icon size={15} />
                      {item.title}
                    </div>
                    <p className="mt-3 text-2xl text-slate-900">
                      {saAuth.isLoading
                        ? "Loading..."
                        : (item.value?.toLocaleString() ?? "—")}
                    </p>
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : (
            <>
              <Card>
                <CardHeader className="flex-row items-center justify-between border-b border-slate-200">
                  <div>
                    <CardTitle>Registration trends</CardTitle>
                    <CardDescription className="mt-1">
                      New users over the last 30 days
                    </CardDescription>
                  </div>
                  <span className="rounded border border-slate-300 px-2 py-1 text-[11px] text-slate-600">
                    30 days
                  </span>
                </CardHeader>
                <CardContent className="h-72 pt-5">
                  {vbTrends.isLoading ? (
                    <div
                      className="flex h-full items-center justify-center text-sm text-slate-500"
                      role="status"
                    >
                      Loading registration trends...
                    </div>
                  ) : vbTrends.data && vbTrends.data.length > 0 ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart
                        data={vbTrends.data}
                        margin={{ top: 10, right: 12, bottom: 8, left: -15 }}
                      >
                        <defs>
                          <linearGradient
                            id="registration-fill"
                            x1="0"
                            y1="0"
                            x2="0"
                            y2="1"
                          >
                            <stop
                              offset="0%"
                              stopColor="var(--color-chart-1)"
                              stopOpacity={0.16}
                            />
                            <stop
                              offset="100%"
                              stopColor="var(--color-chart-1)"
                              stopOpacity={0.01}
                            />
                          </linearGradient>
                        </defs>
                        <CartesianGrid vertical={false} stroke="var(--color-border)" />
                        <XAxis
                          dataKey="date"
                          tick={{ fontSize: 11, fill: "var(--color-muted-foreground)" }}
                          axisLine={false}
                          tickLine={false}
                          minTickGap={28}
                        />
                        <YAxis
                          allowDecimals={false}
                          tick={{ fontSize: 11, fill: "var(--color-muted-foreground)" }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          contentStyle={{
                            borderRadius: 4,
                            backgroundColor: "var(--color-card)",
                            color: "var(--color-foreground)",
                            border: "1px solid var(--color-border)",
                            fontSize: 12,
                          }}
                        />
                        <Area
                          type="monotone"
                          dataKey="count"
                          stroke="var(--color-chart-1)"
                          strokeWidth={2}
                          fill="url(#registration-fill)"
                          name="New registrations"
                          isAnimationActive={false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-slate-500">
                      <BarChart3 size={28} strokeWidth={1.3} />
                      <span>
                        {vbTrends.isError
                          ? "Registration trends are unavailable."
                          : "No registrations in the last 30 days."}
                      </span>
                    </div>
                  )}
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="flex-row items-center justify-between border-b border-slate-200">
                  <CardTitle>Recent registrations</CardTitle>
                  <Link
                    to="/users"
                    className="inline-flex items-center gap-1 text-xs font-medium text-primary-600"
                  >
                    View all users
                    <ArrowUpRight size={14} />
                  </Link>
                </CardHeader>
                <CardContent className="p-0">
                  {vbRecent.data && vbRecent.data.length > 0 ? (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead>
                          <tr>
                            <th>User code</th>
                            <th>Name</th>
                            <th>Masked PAN</th>
                            <th>Registered</th>
                          </tr>
                        </thead>
                        <tbody>
                          {vbRecent.data.map(
                            (u: {
                              userId: string;
                              userCode: string;
                              fullName: string;
                              panNumberMasked: string;
                              registeredAt: string;
                            }) => (
                              <tr key={u.userId}>
                                <td className="font-mono text-xs">
                                  <Link
                                    to={`/users/${u.userId}`}
                                    className="text-primary-600 hover:underline"
                                  >
                                    {u.userCode}
                                  </Link>
                                </td>
                                <td>{u.fullName}</td>
                                <td className="font-mono text-xs">
                                  {u.panNumberMasked}
                                </td>
                                <td className="text-xs text-slate-500">
                                  {new Date(
                                    u.registeredAt,
                                  ).toLocaleDateString()}
                                </td>
                              </tr>
                            ),
                          )}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p
                      className="p-6 text-sm text-slate-500"
                      role={vbRecent.isLoading ? "status" : undefined}
                    >
                      {vbRecent.isLoading
                        ? "Loading recent registrations..."
                        : vbRecent.isError
                          ? "Recent registrations are unavailable."
                          : "No recent registrations."}
                    </p>
                  )}
                </CardContent>
              </Card>
            </>
          )}
        </div>
        <div className="space-y-5">
          <Card>
            <CardHeader className="border-b border-slate-200">
              <CardTitle>Workspace details</CardTitle>
            </CardHeader>
            <CardContent className="pt-5">
              <dl className="space-y-5 text-sm">
                <div>
                  <dt className="text-xs text-slate-500">Application</dt>
                  <dd className="mt-1 font-medium">SIFGuru</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Access level</dt>
                  <dd className="mt-1">
                    {isSuperAdmin
                      ? "Technical administrator"
                      : "Business administrator"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Signed in as</dt>
                  <dd className="mt-1 break-all">{admin?.emailMasked}</dd>
                </div>
              </dl>
              <Link
                to="/profile"
                className="mt-6 inline-flex items-center gap-1 text-xs font-medium text-primary-600"
              >
                Manage your account
                <ArrowUpRight size={14} />
              </Link>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="border-b border-slate-200">
              <CardTitle>Quick access</CardTitle>
            </CardHeader>
            <CardContent className="p-2">
              {quickLinks.map((item) => (
                <Link
                  key={item.href}
                  to={item.href}
                  className="flex items-start gap-3 rounded px-3 py-4 hover:bg-primary-50"
                >
                  <item.icon
                    size={18}
                    className="mt-0.5 shrink-0 text-primary-600"
                    strokeWidth={1.7}
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-primary-600">
                      {item.name}
                    </span>
                    <span className="mt-1 block text-xs leading-5 text-slate-500">
                      {item.description}
                    </span>
                  </span>
                  <ArrowUpRight
                    size={14}
                    className="ml-auto mt-1 shrink-0 text-slate-400"
                  />
                </Link>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
