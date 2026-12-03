import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  env: { ADMIN_MFA_ENABLED: false, JWT_ADMIN_AUDIENCE: "sifguru-admin" },
  prisma: {},
  redis: { set: vi.fn(), get: vi.fn(), del: vi.fn() },
  verifyPassword: vi.fn(),
}));
vi.mock("../src/config/env.js", () => ({ env: mocks.env }));
vi.mock("../src/config/database.js", () => ({ prisma: mocks.prisma }));
vi.mock("../src/config/redis.js", () => ({ redis: mocks.redis }));
vi.mock("../src/security/password.js", () => ({
  verifyPassword: mocks.verifyPassword,
  hashPassword: vi.fn().mockResolvedValue("hash"),
  isCommonPassword: () => false,
}));
vi.mock("../src/security/encryption.js", () => ({
  encrypt: (v) => v,
  decrypt: (v) => v,
  hmac: (v) => v,
  maskEmail: () => "a***@example.test",
  maskMobile: () => "******1234",
  generateOpaqueToken: () => "opaque-token",
  hashOpaqueToken: (v) => v,
}));
vi.mock("../src/security/jwt.js", () => ({
  signAccessToken: () => "access-token",
}));
vi.mock("../src/security/totp.js", () => ({
  generateTotpSecret: vi.fn(),
  buildOtpAuthUri: vi.fn(),
  generateQrDataUrl: vi.fn(),
  verifyTotpCode: vi.fn(),
  generateRecoveryCodes: vi.fn(),
}));
vi.mock("../src/modules/rbac/rbac.service.js", () => ({
  resolveEffectivePermissions: vi.fn(),
  invalidatePermissionCache: vi.fn(),
}));
vi.mock("../src/integrations/email/index.js", () => ({ sendEmail: vi.fn() }));

import {
  adminLogin,
  acceptInvitation,
  reauthenticateAdmin,
  verifyMfa,
} from "../src/modules/adminAuth/adminAuth.service.js";
import { verifyTotpCode } from "../src/security/totp.js";
import { login } from "../src/modules/adminAuth/adminAuth.controller.js";

const user = {
  id: "admin-id",
  emailEncrypted: "admin@example.test",
  mobileEncrypted: "+919000001234",
  profile: { fullName: "Local Admin" },
  createdAt: new Date(),
  credentials: {
    passwordHash: "hash",
    failedLoginAttempts: 0,
    lockedUntil: null,
  },
  userRoles: [{ role: { roleCode: "SUPER_ADMIN" } }],
  mfaCredentials: [{ id: "existing-mfa", verifiedAt: new Date() }],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.env.ADMIN_MFA_ENABLED = false;
  mocks.verifyPassword.mockResolvedValue(true);
  Object.assign(mocks.prisma, {
    application: { findUnique: vi.fn().mockResolvedValue({ id: "app-id" }) },
    user: {
      findUnique: vi.fn().mockResolvedValue(user),
      update: vi.fn().mockResolvedValue(user),
    },
    userCredential: {
      findUnique: vi.fn().mockResolvedValue(user.credentials),
      update: vi.fn(),
      upsert: vi.fn(),
    },
    userRole: { findUnique: vi.fn().mockResolvedValue(user.userRoles[0]) },
    userDevice: { create: vi.fn().mockResolvedValue({ id: "device-id" }) },
    userSession: { create: vi.fn().mockResolvedValue({ id: "session-id" }) },
    loginHistory: { create: vi.fn() },
    auditLog: { create: vi.fn() },
    mfaCredential: { update: vi.fn(), findFirst: vi.fn() },
    mfaRecoveryCode: { createMany: vi.fn() },
    adminInvitation: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findUnique: vi.fn().mockResolvedValue({ adminUserId: user.id }),
    },
    $transaction: vi.fn(async (work) =>
      typeof work === "function" ? work(mocks.prisma) : Promise.all(work),
    ),
  });
});

describe("authenticator enrollment without recovery-code generation", () => {
  beforeEach(() => {
    mocks.env.ADMIN_MFA_ENABLED = true;
    mocks.redis.get.mockResolvedValue(
      JSON.stringify({
        userId: user.id,
        applicationId: "app-id",
        role: "SUPER_ADMIN",
        attempts: 0,
        needsSetup: true,
      }),
    );
    mocks.prisma.mfaCredential.findFirst.mockResolvedValue({
      id: "pending-mfa",
      secretEncrypted: "secret",
      verifiedAt: null,
      lastUsedTimeStep: null,
    });
    verifyTotpCode.mockReturnValue({ valid: true, timeStep: 1000 });
  });

  it("confirms MFA and issues a session without generating or returning recovery codes", async () => {
    const result = await verifyMfa({
      challengeId: "challenge",
      totpCode: "123456",
    });
    expect(result.admin.mfaEnrolled).toBe(true);
    expect(result.tokens.accessToken).toBe("access-token");
    expect(result.recoveryCodes).toBeUndefined();
    expect(mocks.prisma.mfaRecoveryCode.createMany).not.toHaveBeenCalled();
    expect(mocks.prisma.mfaCredential.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ verifiedAt: expect.any(Date) }),
      }),
    );
  });

  it("continues to reject invalid authenticator codes before session issuance", async () => {
    verifyTotpCode.mockReturnValue({ valid: false, timeStep: null });
    await expect(
      verifyMfa({ challengeId: "challenge", totpCode: "000000" }),
    ).rejects.toThrow("Invalid TOTP code");
    expect(mocks.prisma.userSession.create).not.toHaveBeenCalled();
  });
});

describe("temporary local password-only admin authentication", () => {
  const credentials = {
    emailAddress: "admin@example.test",
    password: "test-password",
  };

  it("issues a real session after valid credentials without changing existing MFA", async () => {
    const result = await adminLogin(credentials);
    expect(result.nextStep).toBe("AUTHENTICATED");
    expect(result.tokens.accessToken).toBe("access-token");
    expect(mocks.prisma.userSession.create).toHaveBeenCalledOnce();
    expect(mocks.prisma.mfaCredential.update).not.toHaveBeenCalled();
    expect(mocks.redis.set).not.toHaveBeenCalled();
    expect(mocks.prisma.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "ADMIN_LOGIN",
          eventDetails: {
            authenticationMethod: "PASSWORD",
            mfaRequired: false,
          },
        }),
      }),
    );
  });

  it("still rejects incorrect passwords and never creates a session", async () => {
    mocks.verifyPassword.mockResolvedValue(false);
    await expect(adminLogin(credentials)).rejects.toThrow(
      "Invalid credentials",
    );
    expect(mocks.prisma.userSession.create).not.toHaveBeenCalled();
  });

  it("still rejects non-admin accounts", async () => {
    mocks.prisma.user.findUnique.mockResolvedValue({
      ...user,
      userRoles: [{ role: { roleCode: "CLIENT" } }],
    });
    await expect(adminLogin(credentials)).rejects.toThrow(
      "Invalid credentials",
    );
    expect(mocks.prisma.userSession.create).not.toHaveBeenCalled();
  });

  it("still enforces password lockouts", async () => {
    mocks.prisma.user.findUnique.mockResolvedValue({
      ...user,
      credentials: {
        ...user.credentials,
        lockedUntil: new Date(Date.now() + 60000),
      },
    });
    await expect(adminLogin(credentials)).rejects.toThrow(
      "Too many failed attempts",
    );
    expect(mocks.prisma.userSession.create).not.toHaveBeenCalled();
  });

  it("keeps the authenticator challenge when MFA is enabled", async () => {
    mocks.env.ADMIN_MFA_ENABLED = true;
    expect((await adminLogin(credentials)).nextStep).toBe("MFA_VERIFY");
    expect(mocks.prisma.userSession.create).not.toHaveBeenCalled();
  });

  it("signs in an invited admin without enrollment or recovery codes when disabled", async () => {
    const result = await acceptInvitation({
      invitationToken: "valid-invitation",
      password: "strong-password",
    });
    expect(result.nextStep).toBe("AUTHENTICATED");
    expect(result.recoveryCodes).toBeUndefined();
    expect(mocks.prisma.adminInvitation.updateMany).toHaveBeenCalled();
  });

  it("keeps invitation MFA setup when enabled", async () => {
    mocks.env.ADMIN_MFA_ENABLED = true;
    expect(
      (
        await acceptInvitation({
          invitationToken: "valid-invitation",
          password: "strong-password",
        })
      ).nextStep,
    ).toBe("MFA_SETUP");
    expect(mocks.prisma.userSession.create).not.toHaveBeenCalled();
  });

  it("uses HttpOnly cookies and never returns session tokens in JSON", async () => {
    const res = {
      cookie: vi.fn(),
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };
    const next = vi.fn();
    await login({ body: credentials, ip: "127.0.0.1" }, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.cookie).toHaveBeenCalledWith(
      "sg_admin_access",
      "access-token",
      expect.objectContaining({ httpOnly: true }),
    );
    const payload = res.json.mock.calls[0][0];
    expect(payload.data.nextStep).toBe("AUTHENTICATED");
    expect(payload.data.tokens).toBeUndefined();
  });

  it("requires the password for sensitive actions even without MFA", async () => {
    mocks.verifyPassword.mockResolvedValue(false);
    await expect(
      reauthenticateAdmin({
        userId: user.id,
        sessionId: "session-id",
        password: "wrong",
      }),
    ).rejects.toThrow("Invalid password");
    expect(mocks.redis.set).not.toHaveBeenCalled();
  });

  it("allows password reauthentication when disabled and requires a code when enabled", async () => {
    expect(
      (
        await reauthenticateAdmin({
          userId: user.id,
          sessionId: "session-id",
          password: "valid",
        })
      ).recentMfaProof,
    ).toBeTruthy();
    mocks.env.ADMIN_MFA_ENABLED = true;
    await expect(
      reauthenticateAdmin({
        userId: user.id,
        sessionId: "session-id",
        password: "valid",
      }),
    ).rejects.toThrow("Authenticator code required");
  });
});
