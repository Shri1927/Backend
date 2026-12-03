import { Routes, Route, Navigate } from "react-router-dom";
import { AdminLayout } from "@/components/layout/AdminLayout";
import { AuthLayout } from "@/components/layout/AuthLayout";
import { LoginPage } from "@/pages/LoginPage";
import { AcceptInvitationPage } from "@/pages/AcceptInvitationPage";
import { DashboardPage } from "@/pages/DashboardPage";
import { ProfilePage } from "@/pages/ProfilePage";
import { UserDirectoryPage } from "@/pages/vb/UserDirectoryPage";
import { UserDetailPage } from "@/pages/vb/UserDetailPage";
import { AnalyticsPage } from "@/pages/vb/AnalyticsPage";
import { ReportsPage } from "@/pages/vb/ReportsPage";
import { SupportPage } from "@/pages/vb/SupportPage";
import { PrivacyRequestsPage } from "@/pages/vb/PrivacyRequestsPage";
import { AdminsPage } from "@/pages/superAdmin/AdminsPage";
import { PermissionsPage } from "@/pages/superAdmin/PermissionsPage";
import { SystemHealthPage } from "@/pages/superAdmin/SystemHealthPage";
import { AuditLogsPage } from "@/pages/superAdmin/AuditLogsPage";
import { TechnicalUsersPage } from "@/pages/superAdmin/TechnicalUsersPage";

export function AppRoutes() {
  return (
    <Routes>
      {/* Public / Auth Routes */}
      <Route element={<AuthLayout />}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/accept-invitation" element={<AcceptInvitationPage />} />
      </Route>

      {/* Protected Admin Routes */}
      <Route element={<AdminLayout />}>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/profile" element={<ProfilePage />} />

        {/* VB Admin Routes */}
        <Route path="/users" element={<UserDirectoryPage />} />
        <Route path="/users/:id" element={<UserDetailPage />} />
        <Route path="/analytics" element={<AnalyticsPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/support" element={<SupportPage />} />
        <Route path="/privacy-requests" element={<PrivacyRequestsPage />} />

        {/* Super Admin Routes */}
        <Route path="/super-admin/admins" element={<AdminsPage />} />
        <Route path="/super-admin/permissions" element={<PermissionsPage />} />
        <Route path="/super-admin/users" element={<TechnicalUsersPage />} />
        <Route path="/super-admin/health" element={<SystemHealthPage />} />
        <Route path="/super-admin/audit-logs" element={<AuditLogsPage />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
