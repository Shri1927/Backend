import { randomUUID } from "node:crypto";
import { prisma } from "../../config/database.js";
import { redis } from "../../config/redis.js";
import { env } from "../../config/env.js";
import { AppError } from "../../middleware/errorHandler.js";
import {
  encrypt,
  decrypt,
  hmac,
  maskMobile,
  maskEmail,
  generateOpaqueToken,
  hashOpaqueToken,
} from "../../security/encryption.js";
import {
  hashPassword,
  verifyPassword,
  isCommonPassword,
} from "../../security/password.js";
import { signAccessToken } from "../../security/jwt.js";
import {
  generateTotpSecret,
  buildOtpAuthUri,
  generateQrDataUrl,
  verifyTotpCode,
} from "../../security/totp.js";
import {
  resolveEffectivePermissions,
  invalidatePermissionCache,
} from "../rbac/rbac.service.js";
import { sendEmail } from "../../integrations/email/index.js";

const MFA_CHALLENGE_TTL_SECONDS = 300;
const RECENT_MFA_TTL_SECONDS = 300;
const ADMIN_SESSION_HOURS = 8;
const ADMIN_ACCESS_EXPIRES_IN = 900;
const MAX_FAILED_LOGIN_ATTEMPTS = 5;

function challengeKey(id) {
  return `admin:mfa_chal:${id}`;
}

function recentMfaKey(token) {
  return `admin:recent_mfa:${token}`;
}

async function getSifguruAppId() {
  const app = await prisma.application.findUnique({
    where: { applicationCode: "SIFGURU" },
    select: { id: true },
  });
  if (!app) {
    throw new AppError(
      "Application SIFGURU is not configured.",
      500,
      "APP_NOT_CONFIGURED",
    );
  }
  return app.id;
}

async function createPreMfaChallenge({
  userId,
  applicationId,
  role,
  needsSetup,
}) {
  const challengeId = randomUUID();
  const payload = { userId, applicationId, role, needsSetup, attempts: 0 };
  await redis.set(
    challengeKey(challengeId),
    JSON.stringify(payload),
    "EX",
    MFA_CHALLENGE_TTL_SECONDS,
  );
  return {
    challengeId,
    nextStep: needsSetup ? "MFA_SETUP" : "MFA_VERIFY",
    expiresIn: MFA_CHALLENGE_TTL_SECONDS,
  };
}

async function getPreMfaChallenge(challengeId) {
  const raw = await redis.get(challengeKey(challengeId));
  if (!raw) {
    throw new AppError(
      "MFA challenge is invalid or expired.",
      401,
      "INVALID_MFA_CHALLENGE",
    );
  }
  return JSON.parse(raw);
}

async function issueAdminSession({
  tx,
  userId,
  applicationId,
  role,
  ipAddress,
}) {
  const installationId = randomUUID();
  const device = await tx.userDevice.create({
    data: {
      userId,
      applicationId,
      installationId,
      platform: "WEB_ADMIN",
      deviceModel: "Web Browser",
    },
  });

  const refreshToken = generateOpaqueToken(32);
  const csrfToken = generateOpaqueToken(24);
  const expiresAt = new Date(Date.now() + ADMIN_SESSION_HOURS * 60 * 60 * 1000);

  const session = await tx.userSession.create({
    data: {
      userId,
      applicationId,
      deviceId: device.id,
      refreshTokenHash: hashOpaqueToken(refreshToken),
      tokenFamilyId: randomUUID(),
      ipAddress: ipAddress || null,
      expiresAt,
    },
  });

  const accessToken = signAccessToken(
    {
      sub: userId,
      sid: session.id,
      role,
      appId: applicationId,
    },
    env.JWT_ADMIN_AUDIENCE,
  );

  return {
    accessToken,
    refreshToken,
    csrfToken,
    expiresIn: ADMIN_ACCESS_EXPIRES_IN,
  };
}

/**
 * 75. Admin login; MFA is required unless explicitly disabled for local development.
 */
export async function adminLogin({
  emailAddress,
  password,
  ipAddress,
  requestId,
}) {
  const applicationId = await getSifguruAppId();
  const emailHash = hmac(emailAddress);

  const user = await prisma.user.findUnique({
    where: { emailLookupHash: emailHash },
    include: {
      credentials: true,
      userRoles: {
        where: { applicationId },
        include: { role: true },
      },
      mfaCredentials: {
        where: { revokedAt: null },
        orderBy: { enrolledAt: "desc" },
        take: 1,
      },
    },
  });

  const adminRole = user?.userRoles?.find((ur) =>
    ["SUPER_ADMIN", "VB_ADMIN"].includes(ur.role.roleCode),
  );

  if (!user || !user.credentials || !adminRole) {
    await prisma.loginHistory.create({
      data: {
        userId: user?.id || null,
        applicationId,
        loginMethod: "ADMIN_EMAIL",
        loginSuccess: false,
        failureReason: "INVALID_CREDENTIALS",
        ipAddress: ipAddress || null,
      },
    });
    throw new AppError("Invalid credentials.", 401, "INVALID_CREDENTIALS");
  }

  const now = new Date();
  if (user.credentials.lockedUntil && user.credentials.lockedUntil > now) {
    throw new AppError(
      "Too many failed attempts. Try again later.",
      429,
      "ACCOUNT_THROTTLED",
    );
  }

  const valid = await verifyPassword(user.credentials.passwordHash, password);
  if (!valid) {
    const nextAttempts = user.credentials.failedLoginAttempts + 1;
    await prisma.$transaction([
      prisma.userCredential.update({
        where: { userId: user.id },
        data: {
          failedLoginAttempts: nextAttempts,
          lockedUntil:
            nextAttempts >= MAX_FAILED_LOGIN_ATTEMPTS
              ? new Date(now.getTime() + 15 * 60 * 1000)
              : null,
        },
      }),
      prisma.loginHistory.create({
        data: {
          userId: user.id,
          applicationId,
          loginMethod: "ADMIN_EMAIL",
          loginSuccess: false,
          failureReason: "INVALID_CREDENTIALS",
          ipAddress: ipAddress || null,
        },
      }),
    ]);
    throw new AppError("Invalid credentials.", 401, "INVALID_CREDENTIALS");
  }

  await prisma.userCredential.update({
    where: { userId: user.id },
    data: { failedLoginAttempts: 0, lockedUntil: null },
  });

  const activeMfa = user.mfaCredentials[0];
  const needsSetup = !activeMfa || !activeMfa.verifiedAt;

  if (!env.ADMIN_MFA_ENABLED) {
    return completePasswordSignIn({
      userId: user.id,
      applicationId,
      role: adminRole.role.roleCode,
      ipAddress,
      requestId,
    });
  }

  return createPreMfaChallenge({
    userId: user.id,
    applicationId,
    role: adminRole.role.roleCode,
    needsSetup,
  });
}

/** Issue the normal cookie session after password verification in local password-only mode. */
async function completePasswordSignIn({
  userId,
  applicationId,
  role,
  ipAddress,
  requestId,
}) {
  return prisma.$transaction(async (tx) => {
    const now = new Date();
    const user = await tx.user.update({
      where: { id: userId },
      data: { lastLoginAt: now },
      include: {
        profile: { select: { fullName: true } },
        mfaCredentials: {
          where: { revokedAt: null, verifiedAt: { not: null } },
          select: { id: true },
        },
      },
    });
    const tokens = await issueAdminSession({
      tx,
      userId,
      applicationId,
      role,
      ipAddress,
    });
    await tx.loginHistory.create({
      data: {
        userId,
        applicationId,
        loginMethod: "ADMIN_EMAIL",
        loginSuccess: true,
        ipAddress: ipAddress || null,
      },
    });
    await tx.auditLog.create({
      data: {
        actorUserId: userId,
        actorRole: role,
        targetUserId: userId,
        applicationId,
        action: "ADMIN_LOGIN",
        moduleName: "adminAuth",
        entityType: "user",
        entityId: userId,
        eventDetails: { authenticationMethod: "PASSWORD", mfaRequired: false },
        requestId: requestId || randomUUID(),
        ipAddress: ipAddress || null,
      },
    });
    return {
      nextStep: "AUTHENTICATED",
      admin: {
        adminId: user.id,
        fullName: user.profile?.fullName || "",
        emailMasked: maskEmail(decrypt(user.emailEncrypted)),
        mobileMasked: maskMobile(decrypt(user.mobileEncrypted)),
        role,
        mfaEnrolled: user.mfaCredentials.length > 0,
        createdAt: user.createdAt,
        lastLoginAt: now,
      },
      tokens,
    };
  });
}

/**
 * 76. Setup TOTP MFA for an enrolled-pending admin challenge.
 */
export async function setupMfa({ challengeId }) {
  const chal = await getPreMfaChallenge(challengeId);
  if (!chal.needsSetup) {
    throw new AppError(
      "MFA is already enrolled for this account.",
      400,
      "MFA_ALREADY_ENROLLED",
    );
  }

  const user = await prisma.user.findUnique({
    where: { id: chal.userId },
    select: { emailEncrypted: true },
  });
  if (!user) throw new AppError("Admin not found.", 404, "NOT_FOUND");

  const email = decrypt(user.emailEncrypted);
  const secret = generateTotpSecret();
  const provisioningUri = buildOtpAuthUri(secret, email);
  const qrCode = await generateQrDataUrl(provisioningUri);

  // Revoke any unverified prior pending MFA credentials and create new pending enrollment
  await prisma.$transaction([
    prisma.mfaCredential.updateMany({
      where: { userId: chal.userId, verifiedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
    prisma.mfaCredential.create({
      data: {
        userId: chal.userId,
        mfaMethod: "TOTP",
        secretEncrypted: encrypt(secret),
      },
    }),
  ]);

  return {
    provisioningUri,
    qrCode,
    expiresIn: MFA_CHALLENGE_TTL_SECONDS,
  };
}

/**
 * 77. Verify TOTP code, prevent timestep replay, confirm enrollment if pending, and issue session.
 */
export async function verifyMfa({
  challengeId,
  totpCode,
  ipAddress,
  requestId,
}) {
  const chal = await getPreMfaChallenge(challengeId);
  if (chal.attempts >= 5) {
    await redis.del(challengeKey(challengeId));
    throw new AppError(
      "Too many invalid MFA attempts.",
      429,
      "MFA_MAX_ATTEMPTS",
    );
  }

  const mfa = await prisma.mfaCredential.findFirst({
    where: { userId: chal.userId, revokedAt: null },
    orderBy: { enrolledAt: "desc" },
  });

  if (!mfa) {
    throw new AppError(
      "MFA enrollment not initialized.",
      400,
      "MFA_NOT_INITIALIZED",
    );
  }

  const secret = decrypt(mfa.secretEncrypted);
  const { valid, timeStep } = verifyTotpCode(secret, totpCode);

  if (!valid) {
    chal.attempts += 1;
    await redis.set(
      challengeKey(challengeId),
      JSON.stringify(chal),
      "EX",
      MFA_CHALLENGE_TTL_SECONDS,
    );
    throw new AppError("Invalid TOTP code.", 401, "INVALID_TOTP");
  }

  // Prevent TOTP replay within same or earlier timestep
  if (
    mfa.lastUsedTimeStep !== null &&
    timeStep !== null &&
    BigInt(timeStep) <= mfa.lastUsedTimeStep
  ) {
    throw new AppError(
      "TOTP code already used. Wait for the next code.",
      401,
      "TOTP_REPLAY",
    );
  }

  await redis.del(challengeKey(challengeId));
  const now = new Date();
  const isFirstEnrollment = !mfa.verifiedAt;

  const result = await prisma.$transaction(async (tx) => {
    await tx.mfaCredential.update({
      where: { id: mfa.id },
      data: {
        verifiedAt: mfa.verifiedAt || now,
        lastUsedAt: now,
        lastUsedTimeStep: timeStep !== null ? BigInt(timeStep) : null,
      },
    });

    await tx.user.update({
      where: { id: chal.userId },
      data: { lastLoginAt: now },
    });

    const tokens = await issueAdminSession({
      tx,
      userId: chal.userId,
      applicationId: chal.applicationId,
      role: chal.role,
      ipAddress,
    });

    await tx.loginHistory.create({
      data: {
        userId: chal.userId,
        applicationId: chal.applicationId,
        loginMethod: "ADMIN_EMAIL",
        loginSuccess: true,
        ipAddress: ipAddress || null,
      },
    });

    await tx.auditLog.create({
      data: {
        actorUserId: chal.userId,
        actorRole: chal.role,
        targetUserId: chal.userId,
        applicationId: chal.applicationId,
        action: isFirstEnrollment ? "ADMIN_MFA_ENROLLED" : "ADMIN_LOGIN",
        moduleName: "adminAuth",
        entityType: "user",
        entityId: chal.userId,
        requestId: requestId || randomUUID(),
        ipAddress: ipAddress || null,
      },
    });

    const user = await tx.user.findUnique({
      where: { id: chal.userId },
      include: { profile: { select: { fullName: true } } },
    });

    return {
      admin: {
        adminId: user.id,
        fullName: user.profile?.fullName || "",
        emailMasked: maskEmail(decrypt(user.emailEncrypted)),
        mobileMasked: maskMobile(decrypt(user.mobileEncrypted)),
        role: chal.role,
        mfaEnrolled: true,
        createdAt: user.createdAt,
        lastLoginAt: now,
      },
      tokens,
    };
  });

  return result;
}

/**
 * 78. Rotate admin refresh token atomically.
 */
export async function refreshAdminSession({ refreshToken, ipAddress }) {
  if (!refreshToken) {
    throw new AppError("Refresh token required.", 401, "UNAUTHENTICATED");
  }

  const tokenHash = hashOpaqueToken(refreshToken);
  const now = new Date();

  const result = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw`
      SELECT id, user_id, application_id, device_id, token_family_id, expires_at, revoked_at
      FROM auth.user_sessions
      WHERE refresh_token_hash = ${tokenHash}
      FOR UPDATE
    `;

    const session = rows[0];
    if (!session) {
      throw new AppError(
        "Invalid admin refresh token.",
        401,
        "INVALID_REFRESH_TOKEN",
      );
    }

    if (session.revoked_at !== null) {
      return {
        reuseDetected: true,
        tokenFamilyId: session.token_family_id,
      };
    }

    if (new Date(session.expires_at) <= now) {
      throw new AppError(
        "Admin refresh token expired.",
        401,
        "REFRESH_TOKEN_EXPIRED",
      );
    }

    const userRole = await tx.userRole.findUnique({
      where: {
        userId_applicationId: {
          userId: session.user_id,
          applicationId: session.application_id,
        },
      },
      include: { role: true },
    });

    if (
      !userRole ||
      !["SUPER_ADMIN", "VB_ADMIN"].includes(userRole.role.roleCode)
    ) {
      throw new AppError("Admin role no longer valid.", 403, "FORBIDDEN");
    }

    await tx.userSession.update({
      where: { id: session.id },
      data: { revokedAt: now, revocationReason: "ROTATED" },
    });

    const newRefreshToken = generateOpaqueToken(32);
    const newCsrfToken = generateOpaqueToken(24);
    const expiresAt = new Date(
      now.getTime() + ADMIN_SESSION_HOURS * 60 * 60 * 1000,
    );

    const newSession = await tx.userSession.create({
      data: {
        userId: session.user_id,
        applicationId: session.application_id,
        deviceId: session.device_id,
        refreshTokenHash: hashOpaqueToken(newRefreshToken),
        tokenFamilyId: session.token_family_id,
        ipAddress: ipAddress || null,
        expiresAt,
      },
    });

    const accessToken = signAccessToken(
      {
        sub: session.user_id,
        sid: newSession.id,
        role: userRole.role.roleCode,
        appId: session.application_id,
      },
      env.JWT_ADMIN_AUDIENCE,
    );

    return {
      accessToken,
      refreshToken: newRefreshToken,
      csrfToken: newCsrfToken,
      expiresIn: ADMIN_ACCESS_EXPIRES_IN,
    };
  });

  if (result.reuseDetected) {
    await prisma.userSession.updateMany({
      where: { tokenFamilyId: result.tokenFamilyId, revokedAt: null },
      data: { revokedAt: now, revocationReason: "ADMIN_REFRESH_REUSE" },
    });
    throw new AppError(
      "Refresh token reuse detected.",
      401,
      "TOKEN_REUSE_DETECTED",
    );
  }

  return result;
}

/**
 * 79. Admin logout.
 */
export async function logoutAdmin({
  userId,
  sessionId,
  applicationId,
  role,
  ipAddress,
  requestId,
}) {
  await prisma.$transaction([
    prisma.userSession.updateMany({
      where: { id: sessionId, userId, revokedAt: null },
      data: { revokedAt: new Date(), revocationReason: "ADMIN_LOGOUT" },
    }),
    prisma.auditLog.create({
      data: {
        actorUserId: userId,
        actorRole: role,
        targetUserId: userId,
        applicationId,
        action: "ADMIN_LOGOUT",
        moduleName: "adminAuth",
        entityType: "session",
        entityId: sessionId,
        requestId: requestId || randomUUID(),
        ipAddress: ipAddress || null,
      },
    }),
  ]);
}

/**
 * 80. Get own admin profile & effective permissions.
 */
export async function getAdminMe({ userId, applicationId }) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      profile: { select: { fullName: true } },
      mfaCredentials: {
        where: { revokedAt: null, verifiedAt: { not: null } },
        take: 1,
      },
    },
  });
  if (!user) throw new AppError("Admin not found.", 404, "NOT_FOUND");

  const { roleCode, permissions } = await resolveEffectivePermissions(
    userId,
    applicationId,
  );

  return {
    admin: {
      adminId: user.id,
      fullName: user.profile?.fullName || "",
      emailMasked: maskEmail(decrypt(user.emailEncrypted)),
      mobileMasked: maskMobile(decrypt(user.mobileEncrypted)),
      role: roleCode,
      mfaEnrolled: user.mfaCredentials.length > 0,
      createdAt: user.createdAt,
      lastLoginAt: user.lastLoginAt,
    },
    permissions,
  };
}

/**
 * 81. Admin change own password (revokes all sessions).
 */
export async function changeAdminPassword({
  userId,
  applicationId,
  role,
  currentPassword,
  newPassword,
  ipAddress,
  requestId,
}) {
  if (isCommonPassword(newPassword)) {
    throw new AppError(
      "Password is too common. Choose a stronger passphrase.",
      422,
      "WEAK_PASSWORD",
    );
  }

  const cred = await prisma.userCredential.findUnique({ where: { userId } });
  if (!cred || !(await verifyPassword(cred.passwordHash, currentPassword))) {
    throw new AppError(
      "Current password is incorrect.",
      401,
      "INVALID_CREDENTIALS",
    );
  }

  const newHash = await hashPassword(newPassword);
  const now = new Date();

  await prisma.$transaction([
    prisma.userCredential.update({
      where: { userId },
      data: { passwordHash: newHash, passwordChangedAt: now },
    }),
    prisma.userSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: now, revocationReason: "ADMIN_PASSWORD_CHANGED" },
    }),
    prisma.auditLog.create({
      data: {
        actorUserId: userId,
        actorRole: role,
        targetUserId: userId,
        applicationId,
        action: "ADMIN_PASSWORD_CHANGED",
        moduleName: "adminAuth",
        entityType: "user",
        entityId: userId,
        requestId: requestId || randomUUID(),
        ipAddress: ipAddress || null,
      },
    }),
  ]);

  await invalidatePermissionCache(userId, applicationId);
}

/**
 * 87. Accept VB admin invitation: consume single-use token, set password, issue MFA_SETUP challenge.
 */
export async function acceptInvitation({
  invitationToken,
  password,
  ipAddress,
  requestId,
}) {
  if (isCommonPassword(password)) {
    throw new AppError(
      "Password is too common. Choose a stronger passphrase.",
      422,
      "WEAK_PASSWORD",
    );
  }

  const applicationId = await getSifguruAppId();
  const tokenHash = hashOpaqueToken(invitationToken);
  const passwordHash = await hashPassword(password);
  const now = new Date();

  const adminUser = await prisma.$transaction(async (tx) => {
    const updated = await tx.adminInvitation.updateMany({
      where: {
        tokenHash,
        purpose: "INVITATION",
        consumedAt: null,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      data: { consumedAt: now },
    });

    if (updated.count !== 1) {
      throw new AppError(
        "Invitation token is invalid, expired, or already used.",
        400,
        "INVALID_INVITATION",
      );
    }

    const inv = await tx.adminInvitation.findUnique({
      where: { tokenHash },
      select: { adminUserId: true },
    });

    await tx.userCredential.upsert({
      where: { userId: inv.adminUserId },
      update: { passwordHash, passwordChangedAt: now },
      create: { userId: inv.adminUserId, passwordHash, passwordChangedAt: now },
    });

    await tx.user.update({
      where: { id: inv.adminUserId },
      data: { emailVerifiedAt: now },
    });

    const userRole = await tx.userRole.findUnique({
      where: {
        userId_applicationId: { userId: inv.adminUserId, applicationId },
      },
      include: { role: true },
    });

    if (
      !userRole ||
      !["SUPER_ADMIN", "VB_ADMIN"].includes(userRole.role.roleCode)
    ) {
      throw new AppError("Admin role no longer valid.", 403, "FORBIDDEN");
    }

    await tx.auditLog.create({
      data: {
        actorUserId: inv.adminUserId,
        actorRole: userRole?.role?.roleCode || "VB_ADMIN",
        targetUserId: inv.adminUserId,
        applicationId,
        action: "ADMIN_INVITATION_ACCEPTED",
        moduleName: "adminAuth",
        entityType: "user",
        entityId: inv.adminUserId,
        requestId: requestId || randomUUID(),
        ipAddress: ipAddress || null,
      },
    });

    return {
      userId: inv.adminUserId,
      role: userRole?.role?.roleCode || "VB_ADMIN",
    };
  });

  if (!env.ADMIN_MFA_ENABLED) {
    return completePasswordSignIn({
      userId: adminUser.userId,
      applicationId,
      role: adminUser.role,
      ipAddress,
      requestId,
    });
  }

  return createPreMfaChallenge({
    userId: adminUser.userId,
    applicationId,
    role: adminUser.role,
    needsSetup: true,
  });
}

/**
 * 89. Admin forgot password (uniform 202 response).
 */
export async function forgotAdminPassword({ emailAddress, requestId }) {
  const applicationId = await getSifguruAppId();
  const user = await prisma.user.findUnique({
    where: { emailLookupHash: hmac(emailAddress) },
    include: {
      userRoles: { where: { applicationId }, include: { role: true } },
    },
  });

  const isAdmin = user?.userRoles?.some((ur) =>
    ["SUPER_ADMIN", "VB_ADMIN"].includes(ur.role.roleCode),
  );

  if (user && isAdmin) {
    const rawToken = generateOpaqueToken(32);
    const now = new Date();
    await prisma.adminInvitation.create({
      data: {
        adminUserId: user.id,
        purpose: "PASSWORD_RESET",
        tokenHash: hashOpaqueToken(rawToken),
        createdBy: user.id,
        expiresAt: new Date(now.getTime() + 15 * 60 * 1000),
      },
    });

    await sendEmail({
      to: emailAddress,
      subject: "SIFGuru Admin — Password Reset",
      text: `Use this password reset token: ${rawToken}. It expires in 15 minutes. MFA remains required on sign-in.`,
      html: `<p>Use this password reset token:</p><p><code>${rawToken}</code></p><p>It expires in 15 minutes.</p>`,
      purpose: "ADMIN_PASSWORD_RESET",
      requestId,
    });
  }
}

/**
 * 90. Admin reset password (consumes token, revokes sessions; MFA required on next login).
 */
export async function resetAdminPassword({
  resetToken,
  password,
  ipAddress,
  requestId,
}) {
  if (isCommonPassword(password)) {
    throw new AppError(
      "Password is too common. Choose a stronger passphrase.",
      422,
      "WEAK_PASSWORD",
    );
  }

  const applicationId = await getSifguruAppId();
  const tokenHash = hashOpaqueToken(resetToken);
  const newHash = await hashPassword(password);
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    const updated = await tx.adminInvitation.updateMany({
      where: {
        tokenHash,
        purpose: "PASSWORD_RESET",
        consumedAt: null,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      data: { consumedAt: now },
    });

    if (updated.count !== 1) {
      throw new AppError(
        "Reset token is invalid or expired.",
        400,
        "INVALID_RESET_TOKEN",
      );
    }

    const inv = await tx.adminInvitation.findUnique({
      where: { tokenHash },
      select: { adminUserId: true },
    });

    await tx.userCredential.update({
      where: { userId: inv.adminUserId },
      data: { passwordHash: newHash, passwordChangedAt: now },
    });

    await tx.userSession.updateMany({
      where: { userId: inv.adminUserId, revokedAt: null },
      data: { revokedAt: now, revocationReason: "ADMIN_PASSWORD_RESET" },
    });

    await tx.auditLog.create({
      data: {
        actorUserId: inv.adminUserId,
        actorRole: "ADMIN",
        targetUserId: inv.adminUserId,
        applicationId,
        action: "ADMIN_PASSWORD_RESET",
        moduleName: "adminAuth",
        entityType: "user",
        entityId: inv.adminUserId,
        requestId: requestId || randomUUID(),
        ipAddress: ipAddress || null,
      },
    });
  });
}

/**
 * 91. MFA recovery using a single-use recovery code.
 */
export async function recoverMfa({
  challengeId,
  recoveryCode,
  ipAddress,
  requestId,
}) {
  const chal = await getPreMfaChallenge(challengeId);
  const codeHash = hashOpaqueToken(recoveryCode.trim().toUpperCase());
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    const mfas = await tx.mfaCredential.findMany({
      where: { userId: chal.userId, revokedAt: null },
      select: { id: true },
    });
    const mfaIds = mfas.map((m) => m.id);

    const consumed = await tx.mfaRecoveryCode.updateMany({
      where: {
        mfaCredentialId: { in: mfaIds },
        codeHash,
        consumedAt: null,
      },
      data: { consumedAt: now },
    });

    if (consumed.count !== 1) {
      throw new AppError(
        "Invalid or already used recovery code.",
        401,
        "INVALID_RECOVERY_CODE",
      );
    }

    await tx.mfaCredential.updateMany({
      where: { userId: chal.userId, revokedAt: null },
      data: { revokedAt: now },
    });

    await tx.userSession.updateMany({
      where: { userId: chal.userId, revokedAt: null },
      data: { revokedAt: now, revocationReason: "MFA_RECOVERY" },
    });

    await tx.auditLog.create({
      data: {
        actorUserId: chal.userId,
        actorRole: chal.role,
        targetUserId: chal.userId,
        applicationId: chal.applicationId,
        action: "ADMIN_MFA_RECOVERY_USED",
        moduleName: "adminAuth",
        entityType: "user",
        entityId: chal.userId,
        requestId: requestId || randomUUID(),
        ipAddress: ipAddress || null,
      },
    });
  });

  await redis.del(challengeKey(challengeId));
  return createPreMfaChallenge({
    userId: chal.userId,
    applicationId: chal.applicationId,
    role: chal.role,
    needsSetup: true,
  });
}

/**
 * 92. Re-authenticate admin for high-risk actions -> returns short-lived recentMfaProof.
 */
export async function reauthenticateAdmin({
  userId,
  sessionId,
  password,
  totpCode,
}) {
  const cred = await prisma.userCredential.findUnique({ where: { userId } });
  if (!cred || !(await verifyPassword(cred.passwordHash, password))) {
    throw new AppError("Invalid password.", 401, "INVALID_CREDENTIALS");
  }

  if (env.ADMIN_MFA_ENABLED) {
    if (!totpCode)
      throw new AppError("Authenticator code required.", 422, "TOTP_REQUIRED");
    const mfa = await prisma.mfaCredential.findFirst({
      where: { userId, revokedAt: null, verifiedAt: { not: null } },
      orderBy: { enrolledAt: "desc" },
    });
    if (!mfa) {
      throw new AppError("MFA not enrolled.", 401, "MFA_NOT_ENROLLED");
    }

    const secret = decrypt(mfa.secretEncrypted);
    const { valid, timeStep } = verifyTotpCode(secret, totpCode);
    if (!valid) {
      throw new AppError("Invalid TOTP code.", 401, "INVALID_TOTP");
    }
    if (
      mfa.lastUsedTimeStep !== null &&
      timeStep !== null &&
      BigInt(timeStep) <= mfa.lastUsedTimeStep
    ) {
      throw new AppError("TOTP code already used.", 401, "TOTP_REPLAY");
    }

    await prisma.mfaCredential.update({
      where: { id: mfa.id },
      data: {
        lastUsedAt: new Date(),
        lastUsedTimeStep: timeStep !== null ? BigInt(timeStep) : null,
      },
    });
  }

  const proof = generateOpaqueToken(32);
  await redis.set(
    recentMfaKey(proof),
    JSON.stringify({ userId, sessionId }),
    "EX",
    RECENT_MFA_TTL_SECONDS,
  );

  return {
    recentMfaProof: proof,
    expiresIn: RECENT_MFA_TTL_SECONDS,
  };
}

/**
 * Verify and consume a short-lived recentMfaProof bound to actor + session.
 */
export async function consumeRecentMfaProof({ proofToken, userId, sessionId }) {
  const key = recentMfaKey(proofToken);
  const raw = await redis.get(key);
  if (!raw) {
    throw new AppError(
      "Recent MFA re-authentication required.",
      403,
      "RECENT_MFA_REQUIRED",
    );
  }
  const data = JSON.parse(raw);
  if (data.userId !== userId || data.sessionId !== sessionId) {
    throw new AppError(
      "MFA proof does not match current session.",
      403,
      "RECENT_MFA_INVALID",
    );
  }
  await redis.del(key);
}
