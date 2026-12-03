import api from "@/lib/api";
import type { SifOperations } from "@/types/operations";

export interface AdminUser {
  adminId: string;
  fullName: string;
  emailMasked: string;
  mobileMasked: string;
  role: "SUPER_ADMIN" | "VB_ADMIN";
  mfaEnrolled: boolean;
  createdAt: string;
  lastLoginAt?: string | null;
}

export interface EffectivePermission {
  code: string;
  allowed: boolean;
  source: "role" | "override";
}

export interface PaginationMeta {
  page: number;
  limit: number;
  totalRecords: number;
  totalPages: number;
}

export type AdminSignInResult =
  | { nextStep: "AUTHENTICATED"; admin: AdminUser; expiresIn: number }
  | {
      nextStep: "MFA_SETUP" | "MFA_VERIFY";
      challengeId: string;
      expiresIn: number;
    };

// ── Admin Auth ──────────────────────────────────────────────────────────────

export const adminAuthApi = {
  settings: async () => {
    const res = await api.get("/admin-auth/settings");
    return res.data.data as { mfaRequired: boolean };
  },
  login: async (emailAddress: string, password: string) => {
    const res = await api.post("/admin-auth/login", { emailAddress, password });
    return res.data.data as AdminSignInResult;
  },
  mfaSetup: async (challengeId: string) => {
    const res = await api.post("/admin-auth/mfa/setup", { challengeId });
    return res.data.data as {
      provisioningUri: string;
      qrCode: string;
      expiresIn: number;
    };
  },
  mfaVerify: async (challengeId: string, totpCode: string) => {
    const res = await api.post("/admin-auth/mfa/verify", {
      challengeId,
      totpCode,
    });
    return res.data.data as {
      admin: AdminUser;
      expiresIn: number;
    };
  },
  acceptInvitation: async (
    invitationToken: string,
    password: string,
    confirmPassword: string,
  ) => {
    const res = await api.post("/admin-auth/invitations/accept", {
      invitationToken,
      password,
      confirmPassword,
    });
    return res.data.data as AdminSignInResult;
  },
  me: async () => {
    const res = await api.get("/admin-auth/me");
    return res.data.data as {
      admin: AdminUser;
      permissions: EffectivePermission[];
    };
  },
  logout: async () => {
    await api.post("/admin-auth/logout");
  },
  changePassword: async (
    currentPassword: string,
    newPassword: string,
    confirmPassword: string,
  ) => {
    await api.post("/admin-auth/change-password", {
      currentPassword,
      newPassword,
      confirmPassword,
    });
  },
  reauthenticate: async (password: string, totpCode?: string) => {
    const res = await api.post("/admin-auth/reauthenticate", {
      password,
      totpCode,
    });
    return res.data.data as { recentMfaProof: string; expiresIn: number };
  },
};

// ── VB Admin APIs ───────────────────────────────────────────────────────────

export const vbAdminApi = {
  dashboardSummary: async () => {
    const res = await api.get("/admin/dashboard/summary");
    return res.data.data;
  },
  registrationTrends: async (from: string, to: string, grain = "day") => {
    const res = await api.get("/admin/dashboard/registration-trends", {
      params: { from, to, grain },
    });
    return res.data.data;
  },
  recentUsers: async (limit = 10) => {
    const res = await api.get("/admin/dashboard/recent-users", {
      params: { limit },
    });
    return res.data.data;
  },
  listUsers: async (params: Record<string, string | number | undefined>) => {
    const res = await api.get("/admin/users", { params });
    return {
      data: res.data.data,
      pagination: res.data.pagination as PaginationMeta,
    };
  },
  searchUsers: async (field: "pan" | "mobile" | "email", value: string) => {
    const res = await api.post("/admin/users/search", { field, value });
    return {
      data: res.data.data,
      pagination: res.data.pagination as PaginationMeta,
    };
  },
  getUser: async (userId: string) => {
    const res = await api.get(`/admin/users/${userId}`);
    return res.data.data;
  },
  updateUser: async (userId: string, fullName: string, reason: string) => {
    const res = await api.patch(`/admin/users/${userId}`, { fullName, reason });
    return res.data.data;
  },
  userProfileHistory: async (userId: string) => {
    const res = await api.get(`/admin/users/${userId}/profile-history`);
    return res.data.data;
  },
  userDevices: async (userId: string) => {
    const res = await api.get(`/admin/users/${userId}/devices`);
    return res.data.data;
  },
  userLoginHistory: async (userId: string) => {
    const res = await api.get(`/admin/users/${userId}/login-history`);
    return res.data.data;
  },
  analyticsPlatform: async (from: string, to: string) => {
    const res = await api.get("/admin/analytics/platform-distribution", {
      params: { from, to },
    });
    return res.data.data;
  },
  analyticsFeatures: async (from: string, to: string) => {
    const res = await api.get("/admin/analytics/feature-usage", {
      params: { from, to },
    });
    return res.data.data;
  },
  generateReport: async (payload: {
    reportType: string;
    format: string;
    from?: string;
    to?: string;
  }) => {
    const res = await api.post("/admin/reports/generate", payload);
    return res.data.data as {
      reportId: string;
      jobState: string;
      expiresAt: string;
    };
  },
  downloadReportUrl: (reportId: string) =>
    `${import.meta.env.VITE_API_BASE_URL || "/api/v1"}/admin/reports/${reportId}/download`,
  listSupport: async (params?: Record<string, string | number | undefined>) => {
    const res = await api.get("/admin/support", { params });
    return {
      data: res.data.data,
      pagination: res.data.pagination as PaginationMeta,
    };
  },
  createUserSupport: async (
    userId: string,
    category: string,
    description: string,
  ) => {
    const res = await api.post(`/admin/users/${userId}/support`, {
      category,
      description,
    });
    return res.data.data;
  },
  updateSupport: async (
    supportId: string,
    payload: { resolutionNotes?: string; resolved?: boolean },
  ) => {
    const res = await api.patch(`/admin/support/${supportId}`, payload);
    return res.data.data;
  },
  listPrivacyRequests: async (
    params?: Record<string, string | number | undefined>,
  ) => {
    const res = await api.get("/admin/privacy/requests", { params });
    return {
      data: res.data.data,
      pagination: res.data.pagination as PaginationMeta,
    };
  },
  resolvePrivacyRequest: async (
    requestId: string,
    payload: { resolution: string; notes: string; recentMfaProof: string },
  ) => {
    const res = await api.post(
      `/admin/privacy/requests/${requestId}/resolve`,
      payload,
    );
    return res.data.data;
  },
};

// ── Super Admin APIs ────────────────────────────────────────────────────────

export const superAdminApi = {
  dashboardSummary: async () => {
    const res = await api.get("/super-admin/dashboard/summary");
    return res.data.data;
  },
  dashboardAuth: async () => {
    const res = await api.get("/super-admin/dashboard/authentication");
    return res.data.data;
  },
  dashboardSecurity: async () => {
    const res = await api.get("/super-admin/dashboard/security");
    return res.data.data;
  },
  listAdmins: async (page = 1, limit = 25) => {
    const res = await api.get("/super-admin/admins", {
      params: { page, limit },
    });
    return {
      data: res.data.data as AdminUser[],
      pagination: res.data.pagination as PaginationMeta,
    };
  },
  createAdmin: async (payload: {
    fullName: string;
    emailAddress: string;
    mobileNumber: string;
  }) => {
    const res = await api.post("/super-admin/admins", payload);
    return res.data.data;
  },
  listPermissions: async () => {
    const res = await api.get("/super-admin/permissions");
    return res.data.data;
  },
  getAdminPermissions: async (adminId: string) => {
    const res = await api.get(`/super-admin/admins/${adminId}/permissions`);
    return res.data.data as EffectivePermission[];
  },
  replaceAdminPermissions: async (
    adminId: string,
    permissions: Array<{ code: string; allowed: boolean }>,
    reason: string,
  ) => {
    const res = await api.put(`/super-admin/admins/${adminId}/permissions`, {
      permissions,
      reason,
    });
    return res.data.data as EffectivePermission[];
  },
  systemHealth: async () => {
    const res = await api.get("/super-admin/system/health");
    return res.data.data;
  },
  sifOperations: async (): Promise<SifOperations> => {
    const res = await api.get('/super-admin/system/sif', { timeout: 45000 });
    return res.data.data;
  },
  systemDatabase: async () => {
    const res = await api.get("/super-admin/system/database");
    return res.data.data;
  },
  systemRedis: async () => {
    const res = await api.get("/super-admin/system/redis");
    return res.data.data;
  },
  systemEmail: async () => {
    const res = await api.get("/super-admin/system/email");
    return res.data.data;
  },
  systemSms: async () => {
    const res = await api.get("/super-admin/system/sms");
    return res.data.data;
  },
  auditLogs: async (params?: Record<string, string | number | undefined>) => {
    const res = await api.get("/super-admin/audit-logs", { params });
    return {
      data: res.data.data,
      pagination: res.data.pagination as PaginationMeta,
    };
  },
  loginAttempts: async (
    params?: Record<string, string | number | undefined>,
  ) => {
    const res = await api.get("/super-admin/security/login-attempts", {
      params,
    });
    return {
      data: res.data.data,
      pagination: res.data.pagination as PaginationMeta,
    };
  },
  listTechnicalUsers: async (
    params?: Record<string, string | number | undefined>,
  ) => {
    const res = await api.get("/super-admin/users", { params });
    return {
      data: res.data.data,
      pagination: res.data.pagination as PaginationMeta,
    };
  },
};
