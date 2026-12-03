import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';

vi.mock('../src/config/database.js', () => ({ prisma: {
  $transaction: vi.fn(), $queryRaw: vi.fn(),
  user: { findUnique: vi.fn(), delete: vi.fn() },
  privacyRequest: { findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  verificationProof: { deleteMany: vi.fn() }, otpRequest: { deleteMany: vi.fn() },
  loginHistory: { deleteMany: vi.fn() }, auditLog: { updateMany: vi.fn(), create: vi.fn() },
} }));
vi.mock('../src/modules/adminAuth/adminAuth.service.js', () => ({ consumeRecentMfaProof: vi.fn() }));
vi.mock('../src/modules/rbac/rbac.service.js', () => ({ hasPermission: vi.fn() }));
vi.mock('../src/integrations/email/index.js', () => ({ sendEmail: vi.fn() }));

import { prisma } from '../src/config/database.js';
import { consumeRecentMfaProof } from '../src/modules/adminAuth/adminAuth.service.js';
import { resolvePrivacyRequest } from '../src/modules/vbAdmin/vbAdmin.service.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

const userId = '11111111-1111-4111-8111-111111111111';
const applicationId = '22222222-2222-4222-8222-222222222222';
const request = { id: '33333333-3333-4333-8333-333333333333', userId, applicationId,
  requestType: 'DELETION', identityVerifiedAt: new Date(), completedAt: null };
const resolve = (resolution = 'COMPLETED') => resolvePrivacyRequest({
  requestId: request.id, applicationId, actorUserId: '44444444-4444-4444-8444-444444444444',
  actorSessionId: 'admin-session', recentMfaProof: 'proof', resolution, notes: 'Approved after review',
});

beforeEach(() => {
  vi.resetAllMocks();
  prisma.$transaction.mockImplementation((fn) => fn(prisma));
  prisma.privacyRequest.findFirst.mockResolvedValue({ ...request });
  prisma.privacyRequest.update.mockImplementation(async ({ data }) => ({ ...request, ...data }));
  prisma.user.findUnique.mockResolvedValue({ id: userId, emailLookupHash: Buffer.alloc(32, 1),
    mobileLookupHash: Buffer.alloc(32, 2), memberships: [{ applicationId }],
    userRoles: [{ applicationId, role: { roleCode: 'CLIENT' } }],
    _count: { adminInvitationsCreated: 0, adminInvitationsForUser: 0, reportJobsRequested: 0 } });
});

describe('Privacy erasure completion', () => {
  it.each(['APPROVED', 'COMPLETED'])('erases the identity and releases identifiers before marking %s', async (resolution) => {
    const result = await resolve(resolution);
    expect(prisma.user.delete).toHaveBeenCalledWith({ where: { id: userId } });
    expect(prisma.user.delete.mock.invocationCallOrder[0]).toBeLessThan(prisma.privacyRequest.update.mock.invocationCallOrder[0]);
    expect(prisma.$queryRaw.mock.calls[0][0].join('')).toContain('identity.users');
    expect(prisma.$queryRaw.mock.calls[1][0].join('')).toContain('privacy.privacy_requests');
    expect(prisma.verificationProof.deleteMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { OR: [{ userId }, { destinationHmac: { in: [Buffer.alloc(32, 1), Buffer.alloc(32, 2)] } }] },
    }));
    expect(prisma.otpRequest.deleteMany).toHaveBeenCalled();
    expect(prisma.auditLog.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: { actorUserId: null, targetUserId: null, entityId: null, eventDetails: {}, ipAddress: null },
    }));
    expect(prisma.privacyRequest.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: { userId: null, requestDetails: null, resolutionNotes: 'COMPLETED: Account data erased.' },
    }));
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ targetUserId: null }) }));
    expect(result.sanitizedResolution).toBe('COMPLETED: Account data erased.');
  });

  it('does not claim completion if deleting the identity fails', async () => {
    prisma.user.delete.mockRejectedValue(new Error('database failure'));
    await expect(resolve()).rejects.toThrow('database failure');
    expect(prisma.privacyRequest.update).not.toHaveBeenCalled();
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });

  it('requires administrator reauthentication before touching the request', async () => {
    consumeRecentMfaProof.mockRejectedValue(new Error('invalid proof'));
    await expect(resolve()).rejects.toThrow('invalid proof');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rechecks the locked request and refuses a repeated resolution', async () => {
    prisma.privacyRequest.findFirst.mockResolvedValueOnce(request).mockResolvedValueOnce({ ...request, completedAt: new Date() });
    await expect(resolve()).rejects.toMatchObject({ errorCode: 'PRIVACY_REQUEST_ALREADY_RESOLVED' });
    expect(prisma.user.delete).not.toHaveBeenCalled();
  });

  it('requires verified ownership', async () => {
    prisma.privacyRequest.findFirst.mockResolvedValue({ ...request, identityVerifiedAt: null });
    await expect(resolve()).rejects.toMatchObject({ errorCode: 'ERASURE_NOT_VERIFIED' });
    expect(prisma.user.delete).not.toHaveBeenCalled();
  });

  it.each(['shared', 'admin', 'admin-history'])('requires coordinated review for %s identities', async (kind) => {
    const user = await prisma.user.findUnique();
    if (kind === 'shared') user.memberships.push({ applicationId: 'another-app' });
    if (kind === 'admin') user.userRoles[0].role.roleCode = 'VB_ADMIN';
    if (kind === 'admin-history') user._count.adminInvitationsCreated = 1;
    await expect(resolve()).rejects.toMatchObject({ errorCode: 'ERASURE_REQUIRES_REVIEW' });
    expect(prisma.user.delete).not.toHaveBeenCalled();
    expect(prisma.privacyRequest.update).not.toHaveBeenCalled();
  });

  it('preserves the identity when an erasure request is rejected', async () => {
    await resolve('REJECTED');
    expect(prisma.user.delete).not.toHaveBeenCalled();
    expect(prisma.privacyRequest.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ resolutionNotes: 'REJECTED: Approved after review' }) }));
  });

  it('does not erase an access request', async () => {
    prisma.privacyRequest.findFirst.mockResolvedValue({ ...request, requestType: 'ACCESS' });
    await resolve();
    expect(prisma.user.delete).not.toHaveBeenCalled();
  });
});

describe('Duplicate registration messages', () => {
  it.each([['email_lookup_hash', 'email address'], ['mobile_lookup_hash', 'mobile number'], ['pan_lookup_hash', 'PAN number']])('formats %s without exposing the database field', (field, label) => {
    const err = new Prisma.PrismaClientKnownRequestError('duplicate', {
      code: 'P2002', clientVersion: 'test', meta: { target: [field] },
    });
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    errorHandler(err, { id: 'test-request' }, res, vi.fn());
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      error: { code: 'UNIQUE_CONSTRAINT_VIOLATION', message: `An account with this ${label} already exists.` },
    }));
  });
});
