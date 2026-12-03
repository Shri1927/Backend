import { useState } from "react";
import { toast } from "sonner";
import { Download } from "lucide-react";
import { vbAdminApi } from "@/services/adminApi";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/Card";

export function ReportsPage() {
  const [reportType, setReportType] = useState("registrations");
  const [format, setFormat] = useState("CSV");
  const [loading, setLoading] = useState(false);
  const [lastJob, setLastJob] = useState<{
    reportId: string;
    jobState: string;
    expiresAt: string;
  } | null>(null);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const job = await vbAdminApi.generateReport({ reportType, format });
      setLastJob(job);
      toast.success("Report ready for download");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Report generation failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6 max-w-2xl">
      <h1 className="text-2xl font-semibold text-slate-900">Reports</h1>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Generate Scoped Report</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleGenerate} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Report Type
              </label>
              <select
                className="w-full h-10 rounded-md border border-slate-300 bg-white px-3 text-sm"
                value={reportType}
                onChange={(e) => setReportType(e.target.value)}
              >
                <option value="registrations">Registrations Summary</option>
                <option value="growth">User Growth</option>
                <option value="usage">Usage Overview</option>
                <option value="platform">Platform Distribution</option>
                <option value="features">Feature Engagement</option>
                <option value="directory">Masked User Directory (requires users.export)</option>
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Format
              </label>
              <select
                className="w-full h-10 rounded-md border border-slate-300 bg-white px-3 text-sm"
                value={format}
                onChange={(e) => setFormat(e.target.value)}
              >
                <option value="CSV">CSV</option>
                <option value="XLSX">Excel (XLSX)</option>
                <option value="PDF">PDF</option>
              </select>
            </div>

            <Button type="submit" disabled={loading}>
              {loading ? "Generating..." : "Generate Report"}
            </Button>
          </form>

          {lastJob && (
            <div className="mt-6 flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 p-4">
              <div className="text-sm">
                <p className="font-medium text-emerald-900">Report Ready</p>
                <p className="text-xs text-emerald-700">
                  Expires: {new Date(lastJob.expiresAt).toLocaleString()}
                </p>
              </div>
              <a
                href={vbAdminApi.downloadReportUrl(lastJob.reportId)}
                className="inline-flex items-center gap-2 rounded-md bg-emerald-700 px-3 py-2 text-xs font-medium text-white hover:bg-emerald-800"
              >
                <Download className="h-4 w-4" /> Download
              </a>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

