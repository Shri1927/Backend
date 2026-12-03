import { randomUUID } from 'node:crypto';
import { prisma } from '../../config/database.js';
import { redis } from '../../config/redis.js';
import { env } from '../../config/env.js';
import { AppError } from '../../middleware/errorHandler.js';
import {
  encrypt,
  decrypt,
  hmac,
  generateOtpCode,
  hashOtp,
  verifyOtp,
  generateOpaqueToken,
  hashOpaqueToken,
} from '../../security/encryption.js';
import { sendOtpEmail } from '../../integrations/email/index.js';

/**
 * Enforce distributed per-destination hourly send limit & resend cooldown via Redis.
 * Fails closed (503) in non-test environments if Redis is unavailable.
 */
async function enforceDestinationLimits(destinationHashHex, purpose) {
  if (env.NODE_ENV === 'test') return;

  const cooldownKey = `otp:cooldown:${purpose}:${destinationHashHex}`;
  const rateKey = `otp:rate:${purpose}:${destinationHashHex}`;

  let inCooldown;
  let sentCount;
  try {
    inCooldown = await redis.get(cooldownKey);
    sentCount = Number((await redis.get(rateKey)) || 0);
  } catch {
    throw new AppError(
      'Verification rate-limit service is temporarily unavailable.',
      503,
      'SERVICE_UNAVAILABLE',
    );
  }

  if (inCooldown) {
    throw new AppError(
      'Please wait before requesting another verification code.',
      429,
      'OTP_COOLDOWN',
    );
  }

  if (sentCount >= env.OTP_MAX_SENDS_PER_HOUR) {
    throw new AppError(
      'Verification code send limit exceeded for this destination. Try again later.',
      429,
      'OTP_HOURLY_LIMIT',
    );
  }
}

async function recordDestinationSend(destinationHashHex, purpose) {
  if (env.NODE_ENV === 'test') return;

  const cooldownKey = `otp:cooldown:${purpose}:${destinationHashHex}`;
  const rateKey = `otp:rate:${purpose}:${destinationHashHex}`;

  try {
    const multi = redis.multi();
    multi.set(cooldownKey, '1', 'EX', env.OTP_RESEND_SECONDS);
    multi.incr(rateKey);
    multi.expire(rateKey, 3600, 'NX');
    await multi.exec();
  } catch {
    throw new AppError(
      'Verification rate-limit service is temporarily unavailable.',
      503,
      'SERVICE_UNAVAILABLE',
    );
  }
}

/**
 * Create an email OTP challenge, invalidate any active prior challenges for same destination+purpose,
 * and dispatch via centralized SMTP email service.
 */
export async function requestOtp({
  applicationId,
  destination,
  purpose,
  userId = null,
  requestId,
}) {
  if (!env.EMAIL_OTP_ENABLED) {
    throw new AppError('Email OTP is currently disabled.', 503, 'OTP_DISABLED');
  }

  const destinationHash = hmac(destination);
  const destinationHashHex = destinationHash.toString('hex');

  await enforceDestinationLimits(destinationHashHex, purpose);

  const challengeId = randomUUID();
  const code = generateOtpCode(env.OTP_LENGTH);
  const otpHash = hashOtp(code, challengeId, purpose, destination);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + env.OTP_TTL_SECONDS * 1000);

  await prisma.$transaction(async (tx) => {
    await tx.otpRequest.updateMany({
      where: {
        applicationId,
        destinationLookupHash: destinationHash,
        purpose,
        consumedAt: null,
        invalidatedAt: null,
      },
      data: {
        invalidatedAt: now,
        otpHash: null,
      },
    });

    await tx.otpRequest.create({
      data: {
        id: challengeId,
        userId,
        applicationId,
        destinationEncrypted: encrypt(destination),
        destinationLookupHash: destinationHash,
        channel: 'EMAIL',
        otpHash,
        purpose,
        provider: env.OTP_PROVIDER === 'mock' ? 'MOCK' : 'SMTP',
        deliveryStatus: 'PENDING',
        maxAttempts: env.OTP_MAX_ATTEMPTS,
        expiresAt,
      },
    });
  });

  await recordDestinationSend(destinationHashHex, purpose);

  const delivery = await sendOtpEmail({
    to: destination,
    code,
    purpose,
    requestId,
  });

  await prisma.otpRequest.update({
    where: { id: challengeId },
    data: {
      providerRequestId: delivery.providerRequestId,
      deliveryStatus: delivery.accepted ? 'ACCEPTED' : 'FAILED',
      sentAt: delivery.accepted ? new Date() : null,
      failureReason: delivery.errorCategory,
    },
  });

  return {
    challengeId,
    channel: 'EMAIL',
    expiresIn: env.OTP_TTL_SECONDS,
    resendAfter: env.OTP_RESEND_SECONDS,
  };
}

/**
 * Resend email OTP for an existing challengeId, enforcing cooldown and cumulative hourly limits.
 */
export async function resendOtp({ challengeId, purpose, requestId }) {
  const existing = await prisma.otpRequest.findUnique({
    where: { id: challengeId },
  });

  if (!existing || (purpose && existing.purpose !== purpose)) {
    throw new AppError('Invalid verification challenge.', 400, 'INVALID_CHALLENGE');
  }
  if (existing.consumedAt || existing.invalidatedAt || existing.verifiedAt) {
    throw new AppError('Verification challenge is no longer active.', 400, 'CHALLENGE_INACTIVE');
  }

  const destination = decrypt(existing.destinationEncrypted);
  const destinationHashHex = Buffer.from(existing.destinationLookupHash).toString('hex');

  await enforceDestinationLimits(destinationHashHex, existing.purpose);

  const newChallengeId = randomUUID();
  const code = generateOtpCode(env.OTP_LENGTH);
  const otpHash = hashOtp(code, newChallengeId, existing.purpose, destination);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + env.OTP_TTL_SECONDS * 1000);

  await prisma.$transaction(async (tx) => {
    await tx.otpRequest.update({
      where: { id: challengeId },
      data: {
        invalidatedAt: now,
        otpHash: null,
      },
    });

    await tx.otpRequest.create({
      data: {
        id: newChallengeId,
        userId: existing.userId,
        applicationId: existing.applicationId,
        destinationEncrypted: existing.destinationEncrypted,
        destinationLookupHash: existing.destinationLookupHash,
        channel: 'EMAIL',
        otpHash,
        purpose: existing.purpose,
        provider: env.OTP_PROVIDER === 'mock' ? 'MOCK' : 'SMTP',
        deliveryStatus: 'PENDING',
        maxAttempts: env.OTP_MAX_ATTEMPTS,
        resendCount: existing.resendCount + 1,
        expiresAt,
      },
    });
  });

  await recordDestinationSend(destinationHashHex, existing.purpose);

  const delivery = await sendOtpEmail({
    to: destination,
    code,
    purpose: existing.purpose,
    requestId,
  });

  await prisma.otpRequest.update({
    where: { id: newChallengeId },
    data: {
      providerRequestId: delivery.providerRequestId,
      deliveryStatus: delivery.accepted ? 'ACCEPTED' : 'FAILED',
      sentAt: delivery.accepted ? new Date() : null,
      failureReason: delivery.errorCategory,
    },
  });

  return {
    challengeId: newChallengeId,
    channel: 'EMAIL',
    expiresIn: env.OTP_TTL_SECONDS,
    resendAfter: env.OTP_RESEND_SECONDS,
  };
}

/**
 * Verify an OTP challenge atomically (FOR UPDATE row lock) and issue a short-lived single-use verification proof.
 * Clears otpHash on success to prevent reuse.
 */
export async function verifyOtpChallenge({ challengeId, code, purpose }) {
  const now = new Date();

  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw`
      SELECT id, user_id, destination_encrypted, destination_lookup_hash,
             otp_hash, purpose, attempt_count, max_attempts, expires_at,
             verified_at, consumed_at, invalidated_at
      FROM auth.otp_requests
      WHERE id = ${challengeId}::uuid
      FOR UPDATE
    `;

    const record = rows[0];
    if (!record || (purpose && record.purpose !== purpose)) {
      throw new AppError('Invalid or expired verification code.', 400, 'INVALID_OTP');
    }

    if (record.consumed_at || record.invalidated_at || record.verified_at || !record.otp_hash) {
      throw new AppError('Verification code has already been used or invalidated.', 400, 'OTP_ALREADY_USED');
    }

    if (new Date(record.expires_at) <= now) {
      await tx.otpRequest.update({
        where: { id: challengeId },
        data: { invalidatedAt: now, otpHash: null },
      });
      throw new AppError('Verification code has expired.', 400, 'OTP_EXPIRED');
    }

    if (record.attempt_count >= record.max_attempts) {
      throw new AppError('Maximum verification attempts exceeded.', 429, 'OTP_MAX_ATTEMPTS');
    }

    const destination = decrypt(record.destination_encrypted);
    const isValid = verifyOtp(code, record.otp_hash, challengeId, record.purpose, destination);

    if (!isValid) {
      await tx.otpRequest.update({
        where: { id: challengeId },
        data: { attemptCount: { increment: 1 } },
      });
      throw new AppError('Invalid verification code.', 400, 'INVALID_OTP');
    }

    await tx.otpRequest.update({
      where: { id: challengeId },
      data: {
        verifiedAt: now,
        otpHash: null,
      },
    });

    const proofToken = generateOpaqueToken(32);
    const proofExpiresAt = new Date(
      now.getTime() + env.OTP_VERIFICATION_PROOF_TTL_SECONDS * 1000,
    );

    await tx.verificationProof.create({
      data: {
        challengeId,
        userId: record.user_id,
        purpose: record.purpose,
        destinationHmac: record.destination_lookup_hash,
        tokenHash: hashOpaqueToken(proofToken),
        expiresAt: proofExpiresAt,
      },
    });

    return {
      proofToken,
      purpose: record.purpose,
      expiresIn: env.OTP_VERIFICATION_PROOF_TTL_SECONDS,
    };
  });
}

/**
 * Atomically consume a single-use verification proof inside an active transaction.
 */
export async function consumeVerificationProof({
  tx,
  token,
  purpose,
  destinationHmac,
}) {
  const tokenHash = hashOpaqueToken(token);
  const now = new Date();

  const updated = await tx.verificationProof.updateMany({
    where: {
      tokenHash,
      purpose,
      ...(destinationHmac ? { destinationHmac } : {}),
      consumedAt: null,
      expiresAt: { gt: now },
    },
    data: {
      consumedAt: now,
    },
  });

  if (updated.count !== 1) {
    throw new AppError(
      'Verification proof is invalid, expired, or already used.',
      400,
      'INVALID_VERIFICATION_PROOF',
    );
  }

  return tx.verificationProof.findUnique({
    where: { tokenHash },
  });
}
