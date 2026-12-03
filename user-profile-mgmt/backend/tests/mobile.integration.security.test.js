import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../src/config/database.js', () => ({ prisma: {
  otpRequest: { findUnique: vi.fn() },
} }));
vi.mock('../src/config/redis.js', () => ({ redis: {} }));
vi.mock('../src/modules/otp/otp.service.js', () => ({
  requestOtp: vi.fn(), resendOtp: vi.fn(), verifyOtpChallenge: vi.fn(), consumeVerificationProof: vi.fn(),
}));
vi.mock('../src/integrations/email/index.js', () => ({ sendSecurityNotification: vi.fn() }));

import { prisma } from '../src/config/database.js';
import { verifyOtpChallenge } from '../src/modules/otp/otp.service.js';
import { verifyChangeEmail } from '../src/modules/users/users.service.js';
import { authenticateClient } from '../src/middleware/auth.js';
import { signAccessToken } from '../src/security/jwt.js';
import { env } from '../src/config/env.js';

describe('Mobile email update requires both verification stages', () => {
  beforeEach(() => vi.clearAllMocks());
  it('rejects a new email OTP without consuming it when existing-email proof is missing', async () => {
    prisma.otpRequest.findUnique.mockResolvedValue({ userId: 'client', purpose: 'CHANGE_EMAIL_NEW' });
    await expect(verifyChangeEmail({ userId: 'client', challengeId: 'challenge', otp: '123456' }))
      .rejects.toMatchObject({ statusCode: 400, errorCode: 'INVALID_VERIFICATION_PROOF' });
    expect(verifyOtpChallenge).not.toHaveBeenCalled();
  });
  it('rejects a non-client role even when a token carries the client audience', async () => {
    const token = signAccessToken({ sub: 'user', sid: 'session', appId: 'application', role: 'VB_ADMIN' }, env.JWT_CLIENT_AUDIENCE);
    const next = vi.fn();
    await authenticateClient({ headers: { authorization: `Bearer ${token}` } }, {}, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 401, errorCode: 'INVALID_TOKEN' }));
  });
});
