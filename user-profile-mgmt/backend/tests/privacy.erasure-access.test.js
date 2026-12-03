import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/config/database.js', () => ({ prisma: {
  $transaction: vi.fn(), $queryRaw: vi.fn(),
  application: { findUnique: vi.fn() },
  user: { findUnique: vi.fn(), update: vi.fn() },
  userProfile: { findUnique: vi.fn() },
  userCredential: { findUnique: vi.fn(), update: vi.fn() },
  userApplicationMembership: { updateMany: vi.fn() },
  userDevice: { upsert: vi.fn() },
  userSession: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  privacyRequest: { findFirst: vi.fn(), create: vi.fn() },
  loginHistory: { create: vi.fn() }, auditLog: { create: vi.fn() },
} }));
vi.mock('../src/config/redis.js', () => ({ redis: {} }));
vi.mock('../src/security/password.js', () => ({
  verifyPassword: vi.fn(), needsRehash: () => false,
  hashPassword: vi.fn(), isCommonPassword: () => false,
}));

import { prisma } from '../src/config/database.js';
import { env } from '../src/config/env.js';
import { verifyPassword } from '../src/security/password.js';
import { signAccessToken } from '../src/security/jwt.js';
import { createPrivacyRequest } from '../src/modules/privacy/privacy.service.js';
import { login, refreshSession } from '../src/modules/auth/auth.service.js';
import { authenticateClient } from '../src/middleware/auth.js';

const userId = '11111111-1111-4111-8111-111111111111';
const applicationId = '22222222-2222-4222-8222-222222222222';
const sessionId = '33333333-3333-4333-8333-333333333333';
const requests = [];
const submitPrivacy = (requestType = 'ERASURE') => createPrivacyRequest({
  userId, applicationId, requestType, currentPassword: 'test password',
});

async function authenticate() {
  const token = signAccessToken({ sub: userId, sid: sessionId, appId: applicationId, role: 'CLIENT' }, env.JWT_CLIENT_AUDIENCE);
  const req = { headers: { authorization: `Bearer ${token}` } };
  const next = vi.fn();
  await authenticateClient(req, {}, next);
  return { req, next };
}

beforeEach(() => {
  vi.resetAllMocks();
  requests.length = 0;
  verifyPassword.mockResolvedValue(true);
  const credentials = { passwordHash: 'test hash', failedLoginAttempts: 0, lockedUntil: null };
  const user = { id: userId, userCode: 'TEST', credentials, userRoles: [{ role: { roleCode: 'CLIENT' } }], profile: { fullName: 'Test User' } };
  prisma.application.findUnique.mockResolvedValue({ id: applicationId });
  prisma.user.findUnique.mockResolvedValue(user);
  prisma.userProfile.findUnique.mockResolvedValue({ fullName: 'Test User', user });
  prisma.userCredential.findUnique.mockResolvedValue(credentials);
  prisma.$transaction.mockImplementation((action) => action(prisma));
  prisma.$queryRaw.mockImplementation(async (query) => query.join('').includes('FROM auth.user_sessions') ? [{
    id: sessionId, user_id: userId, application_id: applicationId, device_id: 'device',
    token_family_id: 'family', expires_at: new Date(Date.now() + 3600000), revoked_at: null,
  }] : [{ id: userId }]);
  prisma.privacyRequest.findFirst.mockImplementation(async ({ where }) => requests.find((row) =>
    row.userId === where.userId && row.applicationId === where.applicationId &&
    row.requestType === where.requestType && row.completedAt === where.completedAt) ?? null);
  prisma.privacyRequest.create.mockImplementation(async ({ data }) => {
    const record = { id: 'request', requestedAt: new Date(), completedAt: null, ...data };
    requests.push(record);
    return record;
  });
  prisma.userDevice.upsert.mockResolvedValue({ id: 'device' });
  prisma.userSession.create.mockResolvedValue({ id: sessionId });
  prisma.userSession.findUnique.mockResolvedValue({
    id: sessionId, userId, applicationId, deviceId: 'device', revokedAt: null,
    expiresAt: new Date(Date.now() + 3600000),
  });
});

describe('Deletion requests disable client access', () => {
  it.each(['ABCDE1234F', '9876543210'])('blocks login by %s after a verified erasure request', async (identifier) => {
    const result = await submitPrivacy();
    expect(result).toMatchObject({ requestType: 'ERASURE', completedAt: null });
    expect(prisma.userSession.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ revocationReason: 'ERASURE_INITIATED' }),
    }));
    expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(prisma.privacyRequest.create.mock.invocationCallOrder[0]);
    await expect(login({ identifier, password: 'test password' })).rejects.toMatchObject({ statusCode: 401, errorCode: 'INVALID_CREDENTIALS' });
    expect(prisma.userSession.create).not.toHaveBeenCalled();
  });

  it('blocks a still-active session created before the fix, and its refresh token', async () => {
    await submitPrivacy();
    const { next } = await authenticate();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 401, errorCode: 'SESSION_REVOKED' }));
    await expect(refreshSession({ refreshToken: 'old refresh token' })).rejects.toMatchObject({ statusCode: 401, errorCode: 'SESSION_REVOKED' });
    expect(prisma.userSession.create).not.toHaveBeenCalled();
  });

  it('rechecks erasure within the login transaction before issuing a new session', async () => {
    prisma.privacyRequest.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'concurrent-request' });
    await expect(login({ identifier: '9876543210', password: 'test password' })).rejects.toMatchObject({ errorCode: 'INVALID_CREDENTIALS' });
    expect(prisma.userSession.create).not.toHaveBeenCalled();
    expect(prisma.$queryRaw).toHaveBeenCalled();
  });

  it('keeps other privacy requests from disabling account access', async () => {
    await submitPrivacy('ACCESS');
    await expect(login({ identifier: '9876543210', password: 'test password' })).resolves.toMatchObject({ user: { role: 'CLIENT' } });
    const { req, next } = await authenticate();
    expect(next).toHaveBeenCalledWith();
    expect(req.user.userId).toBe(userId);
    await expect(refreshSession({ refreshToken: 'valid token' })).resolves.toHaveProperty('accessToken');
    expect(prisma.userSession.create).toHaveBeenCalledTimes(2);
  });

  it('does not block this application for another application\'s erasure request', async () => {
    requests.push({ userId, applicationId: 'another-app', requestType: 'DELETION', completedAt: null });
    await expect(login({ identifier: '9876543210', password: 'test password' })).resolves.toHaveProperty('accessToken');
  });

  it('does not keep a rejected, completed request pending', async () => {
    await submitPrivacy();
    requests[0].completedAt = new Date();
    requests[0].resolutionNotes = 'REJECTED: request withdrawn';
    await expect(login({ identifier: '9876543210', password: 'test password' })).resolves.toHaveProperty('accessToken');
  });

  it('does not disable access when password reauthentication fails', async () => {
    verifyPassword.mockResolvedValue(false);
    await expect(submitPrivacy()).rejects.toMatchObject({ errorCode: 'INVALID_CREDENTIALS' });
    expect(prisma.privacyRequest.create).not.toHaveBeenCalled();
    expect(prisma.userSession.updateMany).not.toHaveBeenCalled();
  });
});
