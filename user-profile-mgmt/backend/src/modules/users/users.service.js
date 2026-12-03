import { randomUUID } from 'node:crypto';
import { prisma } from '../../config/database.js';
import { redis } from '../../config/redis.js';
import { env } from '../../config/env.js';
import { AppError } from '../../middleware/errorHandler.js';
import {
  encrypt,
  decrypt,
  hmac,
  hashOpaqueToken,
  maskPan,
  maskMobile,
  maskEmail,
} from '../../security/encryption.js';
import {
  hashPassword,
  verifyPassword,
  isCommonPassword,
} from '../../security/password.js';
import {
  requestOtp,
  resendOtp,
  verifyOtpChallenge,
  consumeVerificationProof,
} from '../otp/otp.service.js';
import { sendSecurityNotification } from '../../integrations/email/index.js';

const DEFAULT_PREFERENCES = {
  language: 'en',
  notifications: {
    marketUpdates: true,
    researchUpdates: true,
  },
};

function pendingMobileKey(challengeId) {
  return `otp:pending_mobile:${challengeId}`;
}

function formatOwnProfile(user) {
  const profile = user.profile;
  const pan = profile?.panEncrypted ? decrypt(profile.panEncrypted) : null;
  const dob = profile?.dobEncrypted ? decrypt(profile.dobEncrypted) : null;
  const mobile = decrypt(user.mobileEncrypted);
  const email = decrypt(user.emailEncrypted);

  return {
    userId: user.id,
    userCode: user.userCode,
    fullName: profile?.fullName || '',
    dateOfBirth: dob,
    panNumberMasked: pan ? maskPan(pan) : null,
    mobileNumber: mobile,
    emailAddress: email,
    mobileVerifiedAt: user.mobileVerifiedAt,
    emailVerifiedAt: user.emailVerifiedAt,
    registeredAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
  };
}

/**
 * 12. Get own profile.
 */
export async function getOwnProfile(userId) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { profile: true },
  });
  if (!user) {
    throw new AppError('User not found.', 404, 'USER_NOT_FOUND');
  }
  return formatOwnProfile(user);
}

/**
 * 13. Update own permitted profile fields (fullName only).
 */
export async function updateOwnProfile({ userId, applicationId, fullName, ipAddress, requestId }) {
  const updated = await prisma.$transaction(async (tx) => {
    const existing = await tx.userProfile.findUnique({
      where: { userId },
      select: { fullName: true },
    });
    if (!existing) {
      throw new AppError('Profile not found.', 404, 'PROFILE_NOT_FOUND');
    }

    await tx.userProfile.update({
      where: { userId },
      data: { fullName },
    });

    if (existing.fullName !== fullName) {
      await tx.profileChangeHistory.create({
        data: {
          userId,
          fieldName: 'full_name',
          oldValueMasked: existing.fullName,
          newValueMasked: fullName,
          changedBy: userId,
          changeReason: 'SELF_SERVICE_UPDATE',
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: userId,
          actorRole: 'CLIENT',
          targetUserId: userId,
          applicationId,
          action: 'PROFILE_UPDATED',
          moduleName: 'users',
          entityType: 'user_profile',
          entityId: userId,
          eventDetails: { fields: ['fullName'] },
          requestId: requestId || randomUUID(),
          ipAddress: ipAddress || null,
        },
      });
    }

    return tx.user.findUnique({
      where: { id: userId },
      include: { profile: true },
    });
  });

  return formatOwnProfile(updated);
}

/**
 * 14. Change own password; revokes all other sessions.
 */
export async function changePassword({
  userId,
  sessionId,
  applicationId,
  currentPassword,
  newPassword,
  ipAddress,
  requestId,
}) {
  if (isCommonPassword(newPassword)) {
    throw new AppError(
      'This password is too common or compromised. Choose a stronger passphrase.',
      422,
      'WEAK_PASSWORD',
    );
  }

  const cred = await prisma.userCredential.findUnique({ where: { userId } });
  if (!cred || !(await verifyPassword(cred.passwordHash, currentPassword))) {
    throw new AppError('Current password is incorrect.', 401, 'INVALID_CREDENTIALS');
  }

  const newHash = await hashPassword(newPassword);
  const now = new Date();

  await prisma.$transaction([
    prisma.userCredential.update({
      where: { userId },
      data: { passwordHash: newHash, passwordChangedAt: now },
    }),
    prisma.userSession.updateMany({
      where: { userId, id: { not: sessionId }, revokedAt: null },
      data: { revokedAt: now, revocationReason: 'PASSWORD_CHANGED' },
    }),
    prisma.auditLog.create({
      data: {
        actorUserId: userId,
        actorRole: 'CLIENT',
        targetUserId: userId,
        applicationId,
        action: 'PASSWORD_CHANGED',
        moduleName: 'users',
        entityType: 'user',
        entityId: userId,
        requestId: requestId || randomUUID(),
        ipAddress: ipAddress || null,
      },
    }),
  ]);
}

async function verifyCurrentPasswordForUser(userId, currentPassword) {
  const cred = await prisma.userCredential.findUnique({ where: { userId } });
  if (!cred || !(await verifyPassword(cred.passwordHash, currentPassword))) {
    throw new AppError('Current password is incorrect.', 401, 'INVALID_CREDENTIALS');
  }
}

/**
 * 15. Request email OTP to authorize mobile number change.
 * Sends OTP to user's existing verified email address; stores encrypted pending mobile in Redis.
 */
export async function requestChangeMobileOtp({
  userId,
  applicationId,
  newMobileNumber,
  currentPassword,
  requestId,
}) {
  await verifyCurrentPasswordForUser(userId, currentPassword);

  const existingWithMobile = await prisma.user.findUnique({
    where: { mobileLookupHash: hmac(newMobileNumber) },
    select: { id: true },
  });
  if (existingWithMobile) {
    throw new AppError('This mobile number is already in use.', 409, 'MOBILE_IN_USE');
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { emailEncrypted: true, emailVerifiedAt: true },
  });
  if (!user || !user.emailVerifiedAt) {
    throw new AppError(
      'A verified email address is required to authorize a mobile number change.',
      400,
      'EMAIL_NOT_VERIFIED',
    );
  }

  const verifiedEmail = decrypt(user.emailEncrypted);
  const otpResult = await requestOtp({
    applicationId,
    destination: verifiedEmail,
    purpose: 'CHANGE_MOBILE',
    userId,
    requestId,
  });

  if (env.NODE_ENV !== 'test') {
    await redis.set(
      pendingMobileKey(otpResult.challengeId),
      encrypt(newMobileNumber).toString('base64'),
      'EX',
      env.OTP_TTL_SECONDS + 300,
    );
  }

  return otpResult;
}

/**
 * 16. Verify email OTP and atomically update mobile number.
 * Clears mobileVerifiedAt because email OTP authorizes the profile change without verifying new mobile ownership.
 */
export async function verifyChangeMobileOtp({
  userId,
  sessionId,
  applicationId,
  challengeId,
  otp,
  ipAddress,
  requestId,
}) {
  const encryptedB64 = await redis.get(pendingMobileKey(challengeId));
  if (!encryptedB64) {
    throw new AppError('Pending mobile change challenge has expired.', 400, 'CHALLENGE_EXPIRED');
  }
  const newMobile = decrypt(Buffer.from(encryptedB64, 'base64'));

  const { proofToken } = await verifyOtpChallenge({
    challengeId,
    code: otp,
    purpose: 'CHANGE_MOBILE',
  });

  const { updatedUser, verifiedEmail } = await prisma.$transaction(async (tx) => {
    const proof = await consumeVerificationProof({
      tx,
      token: proofToken,
      purpose: 'CHANGE_MOBILE',
    });

    if (proof.userId !== userId) {
      throw new AppError('Verification proof does not belong to this user.', 403, 'FORBIDDEN');
    }

    const currentUser = await tx.user.findUnique({
      where: { id: userId },
      select: { mobileEncrypted: true, emailEncrypted: true },
    });
    const oldMobile = decrypt(currentUser.mobileEncrypted);
    const email = decrypt(currentUser.emailEncrypted);
    const now = new Date();

    await tx.user.update({
      where: { id: userId },
      data: {
        mobileEncrypted: encrypt(newMobile),
        mobileLookupHash: hmac(newMobile),
        mobileLastFour: newMobile.slice(-4),
        mobileVerifiedAt: null, // Email verification does not verify mobile ownership
      },
    });

    await tx.userSession.updateMany({
      where: { userId, id: { not: sessionId }, revokedAt: null },
      data: { revokedAt: now, revocationReason: 'MOBILE_CHANGED' },
    });

    await tx.profileChangeHistory.create({
      data: {
        userId,
        fieldName: 'mobile_number',
        oldValueMasked: maskMobile(oldMobile),
        newValueMasked: maskMobile(newMobile),
        changedBy: userId,
        changeReason: 'EMAIL_OTP_AUTHORIZED_CHANGE',
        verificationReference: challengeId,
      },
    });

    await tx.auditLog.create({
      data: {
        actorUserId: userId,
        actorRole: 'CLIENT',
        targetUserId: userId,
        applicationId,
        action: 'MOBILE_CHANGED',
        moduleName: 'users',
        entityType: 'user',
        entityId: userId,
        eventDetails: { newMobileMasked: maskMobile(newMobile) },
        requestId: requestId || randomUUID(),
        ipAddress: ipAddress || null,
      },
    });

    const refreshed = await tx.user.findUnique({
      where: { id: userId },
      include: { profile: true },
    });

    return { updatedUser: refreshed, verifiedEmail: email };
  });

  await redis.del(pendingMobileKey(challengeId)).catch(() => {});

  await sendSecurityNotification({
    to: verifiedEmail,
    eventTitle: 'Mobile number updated',
    message: `The mobile number on your SIFGuru account was updated to ${maskMobile(newMobile)}.`,
    requestId,
  });

  return formatOwnProfile(updatedUser);
}

/**
 * 17. Resend change-mobile email OTP and carry over pending mobile number.
 */
export async function resendChangeMobileOtp({ challengeId, requestId }) {
  const existingB64 = await redis.get(pendingMobileKey(challengeId));
  const res = await resendOtp({
    challengeId,
    purpose: 'CHANGE_MOBILE',
    requestId,
  });
  if (existingB64) {
    await redis.set(
      pendingMobileKey(res.challengeId),
      existingB64,
      'EX',
      env.OTP_TTL_SECONDS + 300,
    );
    await redis.del(pendingMobileKey(challengeId)).catch(() => {});
  }
  return res;
}

/**
 * 18. Two-stage email change request:
 * - Stage 1 (currentPassword): sends OTP to existing verified email (CHANGE_EMAIL_CURRENT)
 * - Stage 2 (newEmailAddress + currentEmailProof): validates Stage 1 proof, checks uniqueness, sends OTP to new email (CHANGE_EMAIL_NEW)
 */
export async function requestChangeEmail({
  userId,
  applicationId,
  body,
  requestId,
}) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { emailEncrypted: true, emailVerifiedAt: true },
  });
  if (!user) throw new AppError('User not found.', 404, 'USER_NOT_FOUND');

  // Stage 1: verify password + current email ownership
  if ('currentPassword' in body) {
    await verifyCurrentPasswordForUser(userId, body.currentPassword);
    if (!user.emailVerifiedAt) {
      throw new AppError(
        'Your current email address is not verified. Verify it first or contact support.',
        400,
        'EMAIL_NOT_VERIFIED',
      );
    }
    const currentEmail = decrypt(user.emailEncrypted);
    const otpRes = await requestOtp({
      applicationId,
      destination: currentEmail,
      purpose: 'CHANGE_EMAIL_CURRENT',
      userId,
      requestId,
    });
    return { ...otpRes, stage: 'CURRENT' };
  }

  // Stage 2: validate unconsumed currentEmailProof, check new email uniqueness, send OTP to new email
  const proof = await prisma.verificationProof.findUnique({
    where: { tokenHash: hashOpaqueToken(body.currentEmailProof) },
  });
  if (
    !proof ||
    proof.userId !== userId ||
    proof.purpose !== 'CHANGE_EMAIL_CURRENT' ||
    proof.consumedAt !== null ||
    proof.expiresAt <= new Date()
  ) {
    throw new AppError(
      'Current email ownership proof is invalid or expired.',
      400,
      'INVALID_VERIFICATION_PROOF',
    );
  }

  const existing = await prisma.user.findUnique({
    where: { emailLookupHash: hmac(body.newEmailAddress) },
    select: { id: true },
  });
  if (existing) {
    throw new AppError('This email address is already in use.', 409, 'EMAIL_IN_USE');
  }

  const otpRes = await requestOtp({
    applicationId,
    destination: body.newEmailAddress,
    purpose: 'CHANGE_EMAIL_NEW',
    userId,
    requestId,
  });
  return { ...otpRes, stage: 'NEW' };
}

/**
 * 19. Verify email change OTP:
 * - If challenge is CHANGE_EMAIL_CURRENT: returns { stage: 'CURRENT', verificationToken, expiresIn }
 * - If challenge is CHANGE_EMAIL_NEW: consumes both proofs, updates email, revokes other sessions, notifies previous email
 */
export async function verifyChangeEmail({
  userId,
  sessionId,
  applicationId,
  challengeId,
  otp,
  currentEmailProof,
  ipAddress,
  requestId,
}) {
  const challenge = await prisma.otpRequest.findUnique({
    where: { id: challengeId },
    select: { purpose: true, userId: true, destinationEncrypted: true },
  });

  if (!challenge || challenge.userId !== userId) {
    throw new AppError('Invalid email verification challenge.', 400, 'INVALID_CHALLENGE');
  }

  if (challenge.purpose === 'CHANGE_EMAIL_CURRENT') {
    const { proofToken, expiresIn } = await verifyOtpChallenge({
      challengeId,
      code: otp,
      purpose: 'CHANGE_EMAIL_CURRENT',
    });
    return {
      stage: 'CURRENT',
      verificationToken: proofToken,
      expiresIn,
    };
  }

  if (challenge.purpose !== 'CHANGE_EMAIL_NEW') {
    throw new AppError('Invalid email verification challenge purpose.', 400, 'INVALID_CHALLENGE');
  }

  // Both stages are mandatory; a code delivered to the new email alone cannot
  // authorize replacing the existing verified email.
  if (!currentEmailProof) {
    throw new AppError('Current email ownership proof is required.', 400, 'INVALID_VERIFICATION_PROOF');
  }

  const { proofToken } = await verifyOtpChallenge({
    challengeId,
    code: otp,
    purpose: 'CHANGE_EMAIL_NEW',
  });

  const newEmail = decrypt(challenge.destinationEncrypted);
  const newEmailHash = hmac(newEmail);

  const { updatedUser, oldEmail } = await prisma.$transaction(async (tx) => {
    const newProof = await consumeVerificationProof({
      tx,
      token: proofToken,
      purpose: 'CHANGE_EMAIL_NEW',
      destinationHmac: newEmailHash,
    });
    if (newProof.userId !== userId) {
      throw new AppError('Forbidden.', 403, 'FORBIDDEN');
    }

    if (currentEmailProof) {
      const currProof = await consumeVerificationProof({
        tx,
        token: currentEmailProof,
        purpose: 'CHANGE_EMAIL_CURRENT',
      });
      if (currProof.userId !== userId) {
        throw new AppError('Forbidden.', 403, 'FORBIDDEN');
      }
    }

    const current = await tx.user.findUnique({
      where: { id: userId },
      select: { emailEncrypted: true },
    });
    const prevEmail = decrypt(current.emailEncrypted);
    const now = new Date();

    await tx.user.update({
      where: { id: userId },
      data: {
        emailEncrypted: encrypt(newEmail),
        emailLookupHash: newEmailHash,
        emailVerifiedAt: now,
      },
    });

    await tx.userSession.updateMany({
      where: { userId, id: { not: sessionId }, revokedAt: null },
      data: { revokedAt: now, revocationReason: 'EMAIL_CHANGED' },
    });

    await tx.profileChangeHistory.create({
      data: {
        userId,
        fieldName: 'email_address',
        oldValueMasked: maskEmail(prevEmail),
        newValueMasked: maskEmail(newEmail),
        changedBy: userId,
        changeReason: 'TWO_STAGE_VERIFIED_CHANGE',
        verificationReference: challengeId,
      },
    });

    await tx.auditLog.create({
      data: {
        actorUserId: userId,
        actorRole: 'CLIENT',
        targetUserId: userId,
        applicationId,
        action: 'EMAIL_CHANGED',
        moduleName: 'users',
        entityType: 'user',
        entityId: userId,
        requestId: requestId || randomUUID(),
        ipAddress: ipAddress || null,
      },
    });

    const refreshed = await tx.user.findUnique({
      where: { id: userId },
      include: { profile: true },
    });

    return { updatedUser: refreshed, oldEmail: prevEmail };
  });

  await sendSecurityNotification({
    to: oldEmail,
    eventTitle: 'Email address changed',
    message: `The email address on your SIFGuru account was changed to ${maskEmail(newEmail)}.`,
    requestId,
  });

  return formatOwnProfile(updatedUser);
}

/**
 * 20. Resend email change OTP (supports CHANGE_EMAIL_CURRENT and CHANGE_EMAIL_NEW).
 */
export async function resendChangeEmail({ userId, challengeId, requestId }) {
  const existing = await prisma.otpRequest.findUnique({
    where: { id: challengeId },
    select: { userId: true, purpose: true },
  });
  if (
    !existing ||
    existing.userId !== userId ||
    !['CHANGE_EMAIL_CURRENT', 'CHANGE_EMAIL_NEW'].includes(existing.purpose)
  ) {
    throw new AppError('Invalid email verification challenge.', 400, 'INVALID_CHALLENGE');
  }
  return resendOtp({
    challengeId,
    purpose: existing.purpose,
    requestId,
  });
}

/**
 * 93. Request 6-digit OTP verification for current registered email.
 */
export async function requestVerifyCurrentEmail({ userId, applicationId, requestId }) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { emailEncrypted: true },
  });
  if (!user) throw new AppError('User not found.', 404, 'USER_NOT_FOUND');

  const emailAddress = decrypt(user.emailEncrypted);
  return requestOtp({
    applicationId,
    destination: emailAddress,
    purpose: 'VERIFY_EMAIL',
    userId,
    requestId,
  });
}

/**
 * 94. Verify current registered email using 6-digit OTP.
 */
export async function verifyCurrentEmail({
  userId,
  applicationId,
  challengeId,
  otp,
  ipAddress,
  requestId,
}) {
  const { proofToken } = await verifyOtpChallenge({
    challengeId,
    code: otp,
    purpose: 'VERIFY_EMAIL',
  });

  const updatedUser = await prisma.$transaction(async (tx) => {
    const proof = await consumeVerificationProof({
      tx,
      token: proofToken,
      purpose: 'VERIFY_EMAIL',
    });
    if (proof.userId !== userId) {
      throw new AppError('Forbidden.', 403, 'FORBIDDEN');
    }

    await tx.user.update({
      where: { id: userId },
      data: { emailVerifiedAt: new Date() },
    });

    await tx.auditLog.create({
      data: {
        actorUserId: userId,
        actorRole: 'CLIENT',
        targetUserId: userId,
        applicationId,
        action: 'EMAIL_VERIFIED',
        moduleName: 'users',
        entityType: 'user',
        entityId: userId,
        requestId: requestId || randomUUID(),
        ipAddress: ipAddress || null,
      },
    });

    return tx.user.findUnique({
      where: { id: userId },
      include: { profile: true },
    });
  });

  return formatOwnProfile(updatedUser);
}

/**
 * 21. List own active sessions/devices.
 */
export async function listOwnSessions({ userId, currentSessionId, page, limit }) {
  const where = {
    userId,
    revokedAt: null,
    expiresAt: { gt: new Date() },
  };

  const [totalRecords, rows] = await Promise.all([
    prisma.userSession.count({ where }),
    prisma.userSession.findMany({
      where,
      include: { device: true },
      orderBy: [{ lastActivityAt: 'desc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  const data = rows.map((s) => ({
    sessionId: s.id,
    deviceLabel: s.device?.deviceModel || s.device?.platform || 'Mobile Device',
    platform: s.device?.platform || 'ANDROID',
    appVersion: s.device?.appVersion || null,
    createdAt: s.createdAt,
    lastActivityAt: s.lastActivityAt,
    expiresAt: s.expiresAt,
    isCurrent: s.id === currentSessionId,
  }));

  return {
    data,
    pagination: {
      page,
      limit,
      totalRecords,
      totalPages: Math.ceil(totalRecords / limit) || 1,
    },
  };
}

/**
 * 22. Revoke a specific own session (idempotent).
 */
export async function revokeOwnSession({ userId, targetSessionId }) {
  await prisma.userSession.updateMany({
    where: { id: targetSessionId, userId, revokedAt: null },
    data: { revokedAt: new Date(), revocationReason: 'USER_REVOKED_SESSION' },
  });
}

/**
 * 23. Revoke all own sessions (including current).
 */
export async function revokeAllOwnSessions({ userId }) {
  await prisma.userSession.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date(), revocationReason: 'USER_REVOKED_ALL' },
  });
}

/**
 * 29. Get user preferences with defaults.
 */
export async function getPreferences(userId) {
  const profile = await prisma.userProfile.findUnique({
    where: { userId },
    select: { preferences: true },
  });
  const stored =
    profile?.preferences && typeof profile.preferences === 'object' ? profile.preferences : {};

  return {
    language: stored.language || DEFAULT_PREFERENCES.language,
    notifications: {
      marketUpdates:
        stored.notifications?.marketUpdates ?? DEFAULT_PREFERENCES.notifications.marketUpdates,
      researchUpdates:
        stored.notifications?.researchUpdates ?? DEFAULT_PREFERENCES.notifications.researchUpdates,
    },
  };
}

/**
 * 30. Update user preferences (allowlisted merge).
 */
export async function updatePreferences({ userId, applicationId, patch, ipAddress, requestId }) {
  const current = await getPreferences(userId);
  const merged = {
    language: patch.language ?? current.language,
    notifications: {
      marketUpdates: patch.notifications?.marketUpdates ?? current.notifications.marketUpdates,
      researchUpdates: patch.notifications?.researchUpdates ?? current.notifications.researchUpdates,
    },
  };

  await prisma.$transaction([
    prisma.userProfile.update({
      where: { userId },
      data: { preferences: merged },
    }),
    prisma.auditLog.create({
      data: {
        actorUserId: userId,
        actorRole: 'CLIENT',
        targetUserId: userId,
        applicationId,
        action: 'PREFERENCES_UPDATED',
        moduleName: 'users',
        entityType: 'user_profile',
        entityId: userId,
        eventDetails: merged,
        requestId: requestId || randomUUID(),
        ipAddress: ipAddress || null,
      },
    }),
  ]);

  return merged;
}
