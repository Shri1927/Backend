import { AppError } from '../../middleware/errorHandler.js';

/**
 * Erase a client identity inside the resolution transaction, with the user row
 * already locked. Keep only scrubbed privacy receipts and audit event metadata.
 */
export async function eraseClientIdentity(tx, { userId, applicationId, now = new Date() }) {
  const user = await tx.user.findUnique({
    where: { id: userId },
    include: {
      memberships: true,
      userRoles: { include: { role: true } },
      _count: { select: {
        adminInvitationsCreated: true, adminInvitationsForUser: true, reportJobsRequested: true,
      } },
    },
  });
  if (!user) return;

  // An application administrator cannot erase another application's identity
  // or an administrator's shared credentials through a client privacy request.
  if (user.memberships.some((m) => m.applicationId !== applicationId) ||
      user.userRoles.some((r) => r.applicationId !== applicationId || r.role.roleCode !== 'CLIENT') ||
      Object.values(user._count).some((count) => count > 0)) {
    throw new AppError(
      'This identity is shared with another application or administrator account. Coordinated erasure is required.',
      409,
      'ERASURE_REQUIRES_REVIEW',
    );
  }

  const destinations = [user.emailLookupHash, user.mobileLookupHash];
  // Registration challenges/proofs may predate the user and have no userId.
  await tx.verificationProof.deleteMany({
    where: { OR: [{ userId }, { destinationHmac: { in: destinations } }] },
  });
  await tx.otpRequest.deleteMany({
    where: { OR: [{ userId }, { destinationLookupHash: { in: destinations } }] },
  });
  await tx.loginHistory.deleteMany({ where: { userId } });
  await tx.auditLog.updateMany({
    where: { OR: [{ actorUserId: userId }, { targetUserId: userId }, { entityId: userId }] },
    data: { actorUserId: null, targetUserId: null, entityId: null, eventDetails: {}, ipAddress: null },
  });
  await tx.privacyRequest.updateMany({
    where: { userId, requestType: 'DELETION', completedAt: null },
    data: { completedAt: now },
  });
  await tx.privacyRequest.updateMany({
    where: { userId },
    data: { userId: null, requestDetails: null, resolutionNotes: 'COMPLETED: Account data erased.' },
  });

  // FK cascades remove profile/PAN, credentials, sessions, devices, MFA,
  // permissions, membership, consents, activity, support and profile history.
  // Deleting the identity also releases the unique email/mobile/PAN hashes.
  await tx.user.delete({ where: { id: userId } });
}
