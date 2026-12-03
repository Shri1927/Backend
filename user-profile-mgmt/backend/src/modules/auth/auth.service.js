import { randomUUID } from 'node:crypto';
import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import { AppError } from '../../middleware/errorHandler.js';
import {
  encrypt,
  decrypt,
  hmac,
  generateOpaqueToken,
  hashOpaqueToken,
} from '../../security/encryption.js';
import {
  hashPassword,
  verifyPassword,
  isCommonPassword,
  needsRehash,
} from '../../security/password.js';
import { signAccessToken } from '../../security/jwt.js';
import { hasPendingErasure, lockClientIdentity } from '../../security/clientAccess.js';
import { classifyLoginIdentifier } from '../../utils/normalizers.js';
import {
  requestOtp,
  resendOtp,
  verifyOtpChallenge,
  consumeVerificationProof,
} from '../otp/otp.service.js';

const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION_MINUTES = 15;
const ACCESS_TOKEN_EXPIRES_IN_SECONDS = 900; // 15m

let cachedAppId = null;

async function getSifguruAppId() {
  if (cachedAppId) return cachedAppId;
  const app = await prisma.application.findUnique({
    where: { applicationCode: 'SIFGURU' },
    select: { id: true },
  });
  if (!app) {
    throw new AppError('Application SIFGURU is not configured.', 500, 'APP_NOT_CONFIGURED');
  }
  cachedAppId = app.id;
  return cachedAppId;
}

function generateUserCode() {
  const rand = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  return `SIF-${rand}`;
}

function normalizePlatformEnum(platform) {
  return String(platform).toUpperCase() === 'IOS' ? 'IOS' : 'ANDROID';
}

async function createSessionWithDevice({ tx, userId, applicationId, device, ipAddress }) {
  await lockClientIdentity(tx, userId);
  if (await hasPendingErasure(tx, userId, applicationId)) {
    throw new AppError('Invalid credentials.', 401, 'INVALID_CREDENTIALS');
  }
  const installationId = device?.installationId || randomUUID();
  const platform = normalizePlatformEnum(device?.platform || 'ANDROID');

  const userDevice = await tx.userDevice.upsert({
    where: {
      userId_applicationId_installationId: {
        userId,
        applicationId,
        installationId,
      },
    },
    update: {
      platform,
      deviceModel: device?.deviceModel ?? undefined,
      osVersion: device?.osVersion ?? undefined,
      appVersion: device?.appVersion ?? undefined,
      lastSeenAt: new Date(),
    },
    create: {
      userId,
      applicationId,
      installationId,
      platform,
      deviceModel: device?.deviceModel ?? null,
      osVersion: device?.osVersion ?? null,
      appVersion: device?.appVersion ?? null,
    },
  });

  const refreshToken = generateOpaqueToken(32);
  const refreshTokenHash = hashOpaqueToken(refreshToken);
  const tokenFamilyId = randomUUID();
  const expiresAt = new Date(
    Date.now() + env.JWT_REFRESH_EXPIRY_DAYS * 24 * 60 * 60 * 1000,
  );

  const session = await tx.userSession.create({
    data: {
      userId,
      applicationId,
      deviceId: userDevice.id,
      refreshTokenHash,
      tokenFamilyId,
      ipAddress: ipAddress || null,
      expiresAt,
    },
  });

  const accessToken = signAccessToken(
    {
      sub: userId,
      sid: session.id,
      role: 'CLIENT',
      appId: applicationId,
    },
    env.JWT_CLIENT_AUDIENCE,
  );

  return {
    accessToken,
    refreshToken,
    expiresIn: ACCESS_TOKEN_EXPIRES_IN_SECONDS,
  };
}

/**
 * 1. Start registration email OTP challenge.
 * Returns uniform response even if email is already registered (prevents enumeration).
 */
export async function requestRegistrationOtp({ emailAddress, requestId }) {
  const applicationId = await getSifguruAppId();
  return requestOtp({
    applicationId,
    destination: emailAddress,
    purpose: 'REGISTRATION',
    requestId,
  });
}

/**
 * 2. Verify registration OTP and return single-use verificationToken.
 */
export async function verifyRegistrationOtp({ challengeId, otp }) {
  const { proofToken, expiresIn } = await verifyOtpChallenge({
    challengeId,
    code: otp,
    purpose: 'REGISTRATION',
  });
  return { verificationToken: proofToken, expiresIn };
}

/**
 * 3. Resend registration OTP.
 */
export async function resendRegistrationOtp({ challengeId, requestId }) {
  return resendOtp({
    challengeId,
    purpose: 'REGISTRATION',
    requestId,
  });
}

/**
 * 4. Complete 7-field client registration atomically.
 */
export async function completeRegistration({ payload, ipAddress, requestId }) {
  if (isCommonPassword(payload.password)) {
    throw new AppError(
      'This password is too common or compromised. Choose a stronger passphrase.',
      422,
      'WEAK_PASSWORD',
    );
  }

  const applicationId = await getSifguruAppId();
  const mobileHash = hmac(payload.mobileNumber);
  const emailHash = hmac(payload.emailAddress);
  const panHash = hmac(payload.panNumber);

  const passwordHash = await hashPassword(payload.password);

  const result = await prisma.$transaction(async (tx) => {
    // 1. Consume single-use email OTP proof bound to REGISTRATION and emailAddress
    await consumeVerificationProof({
      tx,
      token: payload.verificationToken,
      purpose: 'REGISTRATION',
      destinationHmac: emailHash,
    });

    // 2. Verify CLIENT role exists
    const clientRole = await tx.role.findUnique({
      where: { roleCode: 'CLIENT' },
      select: { id: true },
    });
    if (!clientRole) {
      throw new AppError('CLIENT role is not seeded.', 500, 'ROLE_NOT_CONFIGURED');
    }

    // 3. Verify legal documents exist (if any seeded, validate; otherwise allow valid UUID check)
    const docIds = payload.legalAcknowledgments.map((a) => a.documentId);
    const docs = await tx.legalDocument.findMany({
      where: { id: { in: docIds }, applicationId },
      select: { id: true, documentType: true },
    });
    const docsById = new Map(docs.map((d) => [d.id, d]));

    const now = new Date();
    const userId = randomUUID();
    const userCode = generateUserCode();

    // 4. Create user (DB unique constraints prevent concurrent duplicate mobile/email)
    // Email is verified via OTP; mobileNumber is NOT marked verified by email OTP.
    const user = await tx.user.create({
      data: {
        id: userId,
        userCode,
        mobileEncrypted: encrypt(payload.mobileNumber),
        mobileLookupHash: mobileHash,
        mobileLastFour: payload.mobileNumber.slice(-4),
        emailEncrypted: encrypt(payload.emailAddress),
        emailLookupHash: emailHash,
        mobileVerifiedAt: null,
        emailVerifiedAt: now,
        lastLoginAt: now,
      },
    });

    // 5. Create profile (DB unique constraint prevents concurrent duplicate PAN)
    await tx.userProfile.create({
      data: {
        userId,
        fullName: payload.fullName,
        dobEncrypted: encrypt(payload.dateOfBirth),
        panEncrypted: encrypt(payload.panNumber),
        panLookupHash: panHash,
        panLastFour: payload.panNumber.slice(-4),
      },
    });

    // 6. Store Argon2id credential
    await tx.userCredential.create({
      data: {
        userId,
        passwordHash,
      },
    });

    // 7. Assign CLIENT role only (never accept role from client payload)
    await tx.userRole.create({
      data: {
        userId,
        applicationId,
        roleId: clientRole.id,
      },
    });

    // 8. Create application membership
    await tx.userApplicationMembership.create({
      data: {
        userId,
        applicationId,
        firstAccessAt: now,
        lastAccessAt: now,
        registrationSource: payload.device?.platform
          ? normalizePlatformEnum(payload.device.platform)
          : 'MOBILE',
      },
    });

    // 9. Record legal acknowledgments (only for documents present in DB)
    for (const ack of payload.legalAcknowledgments) {
      const doc = docsById.get(ack.documentId);
      if (doc) {
        await tx.userConsent.create({
          data: {
            userId,
            applicationId,
            legalDocumentId: doc.id,
            purposeCode: doc.documentType,
            recordType:
              ack.decision === 'ACCEPTED' ? 'TERMS_ACCEPTANCE' : 'NOTICE_ACKNOWLEDGMENT',
            captureSource: 'MOBILE_SIGNUP',
          },
        });
      }
    }

    // 10. Create device + session + tokens
    const tokens = await createSessionWithDevice({
      tx,
      userId,
      applicationId,
      device: payload.device,
      ipAddress,
    });

    // 11. Audit log
    await tx.auditLog.create({
      data: {
        actorUserId: userId,
        actorRole: 'CLIENT',
        targetUserId: userId,
        applicationId,
        action: 'USER_REGISTERED',
        moduleName: 'auth',
        entityType: 'user',
        entityId: userId,
        eventDetails: { userCode },
        requestId: requestId || randomUUID(),
        ipAddress: ipAddress || null,
      },
    });

    return {
      user: {
        id: user.id,
        userCode: user.userCode,
        fullName: payload.fullName,
        role: 'CLIENT',
      },
      ...tokens,
    };
  });

  return result;
}

/**
 * 5. Client login with PAN or mobile number + password.
 */
export async function login({ identifier, password, device, ipAddress }) {
  const applicationId = await getSifguruAppId();
  const classified = classifyLoginIdentifier(identifier);

  if (!classified) {
    throw new AppError('Invalid credentials.', 401, 'INVALID_CREDENTIALS');
  }

  const lookupHash = hmac(classified.normalized);
  let user = null;

  if (classified.type === 'PAN') {
    const profile = await prisma.userProfile.findUnique({
      where: { panLookupHash: lookupHash },
      include: {
        user: {
          include: {
            credentials: true,
            userRoles: {
              where: { applicationId },
              include: { role: true },
            },
          },
        },
      },
    });
    if (profile?.user) {
      user = { ...profile.user, fullName: profile.fullName };
    }
  } else {
    const found = await prisma.user.findUnique({
      where: { mobileLookupHash: lookupHash },
      include: {
        profile: { select: { fullName: true } },
        credentials: true,
        userRoles: {
          where: { applicationId },
          include: { role: true },
        },
      },
    });
    if (found) {
      user = { ...found, fullName: found.profile?.fullName || '' };
    }
  }

  const isClient = user?.userRoles?.some((ur) => ur.role.roleCode === 'CLIENT');

  if (!user || !user.credentials || !isClient ||
      await hasPendingErasure(prisma, user.id, applicationId)) {
    await prisma.loginHistory.create({
      data: {
        userId: user?.id || null,
        applicationId,
        loginMethod: classified.type,
        loginSuccess: false,
        failureReason: 'INVALID_CREDENTIALS',
        ipAddress: ipAddress || null,
      },
    });
    throw new AppError('Invalid credentials.', 401, 'INVALID_CREDENTIALS');
  }

  const now = new Date();
  if (user.credentials.lockedUntil && user.credentials.lockedUntil > now) {
    await prisma.loginHistory.create({
      data: {
        userId: user.id,
        applicationId,
        loginMethod: classified.type,
        loginSuccess: false,
        failureReason: 'TEMPORARILY_THROTTLED',
        ipAddress: ipAddress || null,
      },
    });
    throw new AppError(
      'Too many failed login attempts. Please try again later.',
      429,
      'ACCOUNT_THROTTLED',
    );
  }

  const passwordValid = await verifyPassword(user.credentials.passwordHash, password);

  if (!passwordValid) {
    const nextAttempts = user.credentials.failedLoginAttempts + 1;
    const shouldLock = nextAttempts >= MAX_FAILED_LOGIN_ATTEMPTS;

    await prisma.$transaction([
      prisma.userCredential.update({
        where: { userId: user.id },
        data: {
          failedLoginAttempts: nextAttempts,
          lockedUntil: shouldLock
            ? new Date(now.getTime() + LOCKOUT_DURATION_MINUTES * 60 * 1000)
            : null,
        },
      }),
      prisma.loginHistory.create({
        data: {
          userId: user.id,
          applicationId,
          loginMethod: classified.type,
          loginSuccess: false,
          failureReason: 'INVALID_CREDENTIALS',
          ipAddress: ipAddress || null,
        },
      }),
    ]);

    throw new AppError('Invalid credentials.', 401, 'INVALID_CREDENTIALS');
  }

  // Upgrade password hash if Argon2id parameters evolved
  const upgradedHash = needsRehash(user.credentials.passwordHash)
    ? await hashPassword(password)
    : null;

  return prisma.$transaction(async (tx) => {
    await tx.userCredential.update({
      where: { userId: user.id },
      data: {
        failedLoginAttempts: 0,
        lockedUntil: null,
        ...(upgradedHash && { passwordHash: upgradedHash }),
      },
    });

    await tx.user.update({
      where: { id: user.id },
      data: { lastLoginAt: now },
    });

    await tx.userApplicationMembership.updateMany({
      where: { userId: user.id, applicationId },
      data: { lastAccessAt: now },
    });

    const tokens = await createSessionWithDevice({
      tx,
      userId: user.id,
      applicationId,
      device,
      ipAddress,
    });

    await tx.loginHistory.create({
      data: {
        userId: user.id,
        applicationId,
        loginMethod: classified.type,
        loginSuccess: true,
        ipAddress: ipAddress || null,
      },
    });

    return {
      user: {
        id: user.id,
        userCode: user.userCode,
        fullName: user.fullName,
        role: 'CLIENT',
      },
      ...tokens,
    };
  });
}

/**
 * 6. Atomic refresh token rotation with reuse detection.
 */
export async function refreshSession({ refreshToken, ipAddress }) {
  const tokenHash = hashOpaqueToken(refreshToken);
  const now = new Date();

  const result = await prisma.$transaction(async (tx) => {
    // Match erasure's user-then-session lock order to avoid deadlocks.
    const owner = await tx.userSession.findUnique({
      where: { refreshTokenHash: tokenHash },
      select: { userId: true },
    });
    if (!owner) {
      throw new AppError('Invalid refresh token.', 401, 'INVALID_REFRESH_TOKEN');
    }
    await lockClientIdentity(tx, owner.userId);
    const rows = await tx.$queryRaw`
      SELECT id, user_id, application_id, device_id, token_family_id, expires_at, revoked_at
      FROM auth.user_sessions
      WHERE refresh_token_hash = ${tokenHash}
      FOR UPDATE
    `;

    const session = rows[0];
    if (!session) {
      throw new AppError('Invalid refresh token.', 401, 'INVALID_REFRESH_TOKEN');
    }

    if (await hasPendingErasure(tx, session.user_id, session.application_id)) {
      throw new AppError('Session is invalid or expired.', 401, 'SESSION_REVOKED');
    }

    // Reuse detection: return marker so family revocation commits outside this transaction
    if (session.revoked_at !== null) {
      return {
        reuseDetected: true,
        tokenFamilyId: session.token_family_id,
      };
    }

    if (new Date(session.expires_at) <= now) {
      throw new AppError('Refresh token has expired.', 401, 'REFRESH_TOKEN_EXPIRED');
    }

    // Revoke current token and issue rotated sibling in the same family
    await tx.userSession.update({
      where: { id: session.id },
      data: {
        revokedAt: now,
        revocationReason: 'ROTATED',
      },
    });

    const newRefreshToken = generateOpaqueToken(32);
    const newRefreshHash = hashOpaqueToken(newRefreshToken);
    const expiresAt = new Date(
      now.getTime() + env.JWT_REFRESH_EXPIRY_DAYS * 24 * 60 * 60 * 1000,
    );

    const newSession = await tx.userSession.create({
      data: {
        userId: session.user_id,
        applicationId: session.application_id,
        deviceId: session.device_id,
        refreshTokenHash: newRefreshHash,
        tokenFamilyId: session.token_family_id,
        ipAddress: ipAddress || null,
        expiresAt,
      },
    });

    const accessToken = signAccessToken(
      {
        sub: session.user_id,
        sid: newSession.id,
        role: 'CLIENT',
        appId: session.application_id,
      },
      env.JWT_CLIENT_AUDIENCE,
    );

    return {
      accessToken,
      refreshToken: newRefreshToken,
      expiresIn: ACCESS_TOKEN_EXPIRES_IN_SECONDS,
    };
  });

  if (result.reuseDetected) {
    await prisma.userSession.updateMany({
      where: {
        tokenFamilyId: result.tokenFamilyId,
        revokedAt: null,
      },
      data: {
        revokedAt: now,
        revocationReason: 'REFRESH_TOKEN_REUSE_DETECTED',
      },
    });
    throw new AppError('Refresh token reuse detected. Session family revoked.', 401, 'TOKEN_REUSE_DETECTED');
  }

  return result;
}

/**
 * 7. Revoke current session on logout.
 */
export async function logout({ userId, sessionId, applicationId, ipAddress, requestId }) {
  const now = new Date();
  await prisma.$transaction([
    prisma.userSession.updateMany({
      where: { id: sessionId, userId, revokedAt: null },
      data: { revokedAt: now, revocationReason: 'USER_LOGOUT' },
    }),
    prisma.auditLog.create({
      data: {
        actorUserId: userId,
        actorRole: 'CLIENT',
        targetUserId: userId,
        applicationId,
        action: 'USER_LOGOUT',
        moduleName: 'auth',
        entityType: 'session',
        entityId: sessionId,
        requestId: requestId || randomUUID(),
        ipAddress: ipAddress || null,
      },
    }),
  ]);
}

/**
 * 8. Initiate forgot-password OTP flow with uniform response (no enumeration).
 */
export async function forgotPassword({ identifier, requestId }) {
  const applicationId = await getSifguruAppId();
  const classified = classifyLoginIdentifier(identifier);

  if (classified) {
    const lookupHash = hmac(classified.normalized);
    let user = null;

    if (classified.type === 'PAN') {
      const profile = await prisma.userProfile.findUnique({
        where: { panLookupHash: lookupHash },
        include: {
          user: {
            include: {
              userRoles: { where: { applicationId }, include: { role: true } },
            },
          },
        },
      });
      user = profile?.user || null;
    } else {
      user = await prisma.user.findUnique({
        where: { mobileLookupHash: lookupHash },
        include: {
          userRoles: { where: { applicationId }, include: { role: true } },
        },
      });
    }

    const isClient = user?.userRoles?.some((ur) => ur.role.roleCode === 'CLIENT');
    if (user && isClient && user.emailVerifiedAt) {
      const emailAddress = decrypt(user.emailEncrypted);
      const otpResult = await requestOtp({
        applicationId,
        destination: emailAddress,
        purpose: 'FORGOT_PASSWORD',
        userId: user.id,
        requestId,
      });
      return {
        challengeId: otpResult.challengeId,
        channel: 'EMAIL',
        expiresIn: otpResult.expiresIn,
        resendAfter: otpResult.resendAfter,
      };
    }
  }

  // Uniform response even if account does not exist or email is unverified
  return {
    challengeId: randomUUID(),
    channel: 'EMAIL',
    expiresIn: env.OTP_TTL_SECONDS,
    resendAfter: env.OTP_RESEND_SECONDS,
  };
}

/**
 * 9. Verify recovery OTP and issue single-use resetToken.
 */
export async function verifyRecoveryOtp({ challengeId, otp }) {
  const { proofToken, expiresIn } = await verifyOtpChallenge({
    challengeId,
    code: otp,
    purpose: 'FORGOT_PASSWORD',
  });
  return { resetToken: proofToken, expiresIn };
}

/**
 * 10. Resend recovery OTP.
 */
export async function resendRecoveryOtp({ challengeId, requestId }) {
  return resendOtp({
    challengeId,
    purpose: 'FORGOT_PASSWORD',
    requestId,
  });
}

/**
 * 11. Consume resetToken, update Argon2id password hash, and revoke all sessions.
 */
export async function resetPassword({ resetToken, password, ipAddress, requestId }) {
  if (isCommonPassword(password)) {
    throw new AppError(
      'This password is too common or compromised. Choose a stronger passphrase.',
      422,
      'WEAK_PASSWORD',
    );
  }

  const applicationId = await getSifguruAppId();
  const newHash = await hashPassword(password);
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    const proof = await consumeVerificationProof({
      tx,
      token: resetToken,
      purpose: 'FORGOT_PASSWORD',
    });

    if (!proof.userId) {
      throw new AppError('Invalid password reset proof.', 400, 'INVALID_VERIFICATION_PROOF');
    }

    await tx.userCredential.update({
      where: { userId: proof.userId },
      data: {
        passwordHash: newHash,
        passwordChangedAt: now,
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });

    // Revoke all active sessions across all devices
    await tx.userSession.updateMany({
      where: { userId: proof.userId, revokedAt: null },
      data: {
        revokedAt: now,
        revocationReason: 'PASSWORD_RESET',
      },
    });

    await tx.auditLog.create({
      data: {
        actorUserId: proof.userId,
        actorRole: 'CLIENT',
        targetUserId: proof.userId,
        applicationId,
        action: 'PASSWORD_RESET',
        moduleName: 'auth',
        entityType: 'user',
        entityId: proof.userId,
        requestId: requestId || randomUUID(),
        ipAddress: ipAddress || null,
      },
    });
  });
}

