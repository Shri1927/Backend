// ─── Core User Types ─────────────────────────────────────────────────────────

export interface User {
  id: string;
  fullName: string;
  email: string | null;
  mobileNumber: string;
  panLast4: string;
  dateOfBirth: string | null;
  emailVerified: boolean;
  mobileVerified: boolean;
  status: "ACTIVE" | "LOCKED" | "SUSPENDED" | "DELETED";
  role: "CLIENT" | "VB_ADMIN" | "SUPER_ADMIN";
  createdAt: string;
  updatedAt: string;
  lastLoginAt: string | null;
}

export interface Profile {
  id: string;
  userId: string;
  fullName: string;
  email: string | null;
  mobileNumber: string;
  panMasked: string;
  dateOfBirth: string | null;
  emailVerified: boolean;
  mobileVerified: boolean;
  avatarUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

// ─── Admin Views ─────────────────────────────────────────────────────────────

export interface AdminSummary {
  id: string;
  fullName: string;
  email: string;
  role: "VB_ADMIN" | "SUPER_ADMIN";
  mfaEnabled: boolean;
  status: "ACTIVE" | "LOCKED" | "SUSPENDED";
  lastLoginAt: string | null;
  createdAt: string;
}

export interface UserSummary {
  id: string;
  fullName: string;
  email: string | null;
  mobileNumber: string;
  status: "ACTIVE" | "LOCKED" | "SUSPENDED" | "DELETED";
  emailVerified: boolean;
  mobileVerified: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

// ─── Session & Device ────────────────────────────────────────────────────────

export interface Session {
  id: string;
  userId: string;
  deviceId: string | null;
  ipAddress: string;
  userAgent: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  isCurrent: boolean;
}

export interface Device {
  id: string;
  userId: string;
  deviceName: string;
  platform: string;
  osVersion: string | null;
  appVersion: string | null;
  lastActiveAt: string;
  createdAt: string;
}

// ─── Events & Audit ──────────────────────────────────────────────────────────

export interface LoginEvent {
  id: string;
  userId: string;
  ipAddress: string;
  userAgent: string;
  method: "PAN" | "MOBILE";
  success: boolean;
  failureReason: string | null;
  createdAt: string;
}

export interface AuditEvent {
  id: string;
  actorId: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string | null;
  metadata: Record<string, unknown>;
  ipAddress: string;
  createdAt: string;
}

// ─── Support & Privacy ───────────────────────────────────────────────────────

export interface SupportRecord {
  id: string;
  userId: string;
  adminId: string | null;
  type: "NOTE" | "PASSWORD_RESET" | "UNLOCK" | "CONTACT_CHANGE";
  description: string;
  createdAt: string;
}

export interface PrivacyRequest {
  id: string;
  userId: string;
  type: "DATA_EXPORT" | "DATA_DELETION" | "DATA_CORRECTION";
  status: "PENDING" | "IN_PROGRESS" | "COMPLETED" | "REJECTED";
  reason: string | null;
  processedBy: string | null;
  processedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

// ─── Dashboard & Analytics ───────────────────────────────────────────────────

export interface DashboardSummary {
  totalUsers: number;
  activeUsers: number;
  newUsersToday: number;
  newUsersThisMonth: number;
  lockedAccounts: number;
  pendingPrivacyRequests: number;
}

export interface Trend {
  date: string;
  count: number;
}

export interface PlatformMetric {
  platform: string;
  count: number;
  percentage: number;
}

export interface FeatureMetric {
  feature: string;
  usageCount: number;
  uniqueUsers: number;
}

// ─── API Response Types ──────────────────────────────────────────────────────

export interface ApiResponse<T> {
  success: boolean;
  data: T;
  message?: string;
  requestId?: string;
}

export interface PaginatedResponse<T> {
  success: boolean;
  data: T[];
  pagination: Pagination;
  requestId?: string;
}

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNext: boolean;
  hasPrevious: boolean;
}

export interface ApiError {
  success: false;
  error: {
    code: string;
    message: string;
    details?: Record<string, string[]>;
  };
  requestId?: string;
}
