import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";
import { vbAdminApi } from "@/services/adminApi";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/Card";

export function AnalyticsPage() {
  const [days, setDays] = useState(30);
  const to = new Date().toISOString();
  const from = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

  const platformQuery = useQuery({
    queryKey: ["vb", "analytics-platform", days],
    queryFn: () => vbAdminApi.analyticsPlatform(from, to),
  });

  const featuresQuery = useQuery({
    queryKey: ["vb", "analytics-features", days],
    queryFn: () => vbAdminApi.analyticsFeatures(from, to),
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold text-slate-900">User Analytics</h1>
        <select
          className="h-9 rounded-md border border-slate-300 bg-white px-3 text-sm"
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
        >
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
        </select>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Platform Distribution</CardTitle>
          </CardHeader>
          <CardContent className="h-72">
            {platformQuery.data && platformQuery.data.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={platformQuery.data}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                  <XAxis
                    dataKey="platform"
                    tick={{ fill: "var(--color-muted-foreground)" }}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: "var(--color-muted-foreground)" }}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "var(--color-card)",
                      borderColor: "var(--color-border)",
                      color: "var(--color-foreground)",
                    }}
                    cursor={{ fill: "var(--color-muted)" }}
                  />
                  <Bar dataKey="uniqueUsers" fill="var(--color-chart-1)" name="Unique Users" />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-sm text-slate-500">
                No platform activity in this range.
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Feature Engagement</CardTitle>
          </CardHeader>
          <CardContent className="h-72">
            {featuresQuery.data && featuresQuery.data.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={featuresQuery.data} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
                  <XAxis
                    type="number"
                    allowDecimals={false}
                    tick={{ fill: "var(--color-muted-foreground)" }}
                  />
                  <YAxis
                    dataKey="featureName"
                    type="category"
                    width={150}
                    tick={{ fontSize: 11, fill: "var(--color-muted-foreground)" }}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: "var(--color-card)",
                      borderColor: "var(--color-border)",
                      color: "var(--color-foreground)",
                    }}
                    cursor={{ fill: "var(--color-muted)" }}
                  />
                  <Bar dataKey="uniqueUsers" fill="var(--color-chart-2)" name="Unique Users" />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-sm text-slate-500">
                No feature usage events in this range.
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

