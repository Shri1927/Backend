import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { lockClientIdentity } from '../security/clientAccess.js';
import { eraseClientIdentity } from '../modules/privacy/erasure.service.js';

// Explicit repair of ONE verified, approved legacy request. Default is a
// rollback rehearsal; --apply is required to commit. Never match users by email.
const [privacyRequestId, mode] = process.argv.slice(2);
if (!/^[0-9a-f-]{36}$/i.test(privacyRequestId || '') || (mode && mode !== '--apply')) {
  throw new Error('Usage: node --env-file=../.env src/scripts/repairCompletedErasure.js <request-uuid> [--apply]');
}
const prisma = new PrismaClient();
const rehearsal = new Error('ROLLBACK_REHEARSAL');
let result;
try {
  await prisma.$transaction(async (tx) => {
    const initial = await tx.privacyRequest.findUnique({ where: { id: privacyRequestId } });
    if (!initial?.userId) throw new Error('The request has no remaining linked account. Nothing will be deleted.');
    await lockClientIdentity(tx, initial.userId);
    await tx.$queryRaw`SELECT id FROM privacy.privacy_requests WHERE id = ${privacyRequestId}::uuid FOR UPDATE`;
    const request = await tx.privacyRequest.findUnique({ where: { id: privacyRequestId } });
    assert(request?.userId && request.requestType === 'DELETION' && request.identityVerifiedAt &&
      request.completedAt && /^(APPROVED|COMPLETED):/.test(request.resolutionNotes || ''),
    'Repair requires a verified deletion request already approved or completed by an administrator.');
    const userId = request.userId;
    const original = await tx.user.findUnique({ where: { id: userId }, include: { profile: true } });
    assert(original, 'Account no longer exists.');
    await eraseClientIdentity(tx, { userId, applicationId: request.applicationId });

    // Verify the actual database cascades and all reusable identifiers.
    assert.equal(await tx.user.count({ where: { id: userId } }), 0);
    for (const model of ['userProfile', 'userCredential', 'userSession', 'userDevice', 'userRole',
      'userApplicationMembership', 'userConsent', 'userActivityEvent', 'supportRecord', 'profileChangeHistory']) {
      assert.equal(await tx[model].count({ where: { userId } }), 0, `${model} still contains account data`);
    }
    const receipt = await tx.privacyRequest.findUnique({ where: { id: privacyRequestId } });
    assert.equal(receipt.userId, null);
    assert.equal(receipt.requestDetails, null);
    assert.equal(await tx.user.count({ where: { OR: [
      { emailLookupHash: original.emailLookupHash }, { mobileLookupHash: original.mobileLookupHash },
    ] } }), 0);
    if (original.profile?.panLookupHash) {
      assert.equal(await tx.userProfile.count({ where: { panLookupHash: original.profile.panLookupHash } }), 0);
    }

    if (mode !== '--apply') {
      // Prove the unique constraints allow a new identity with the same
      // identifiers. This insert and the deletion both roll back together.
      const replacement = await tx.user.create({ data: {
        userCode: original.userCode, emailEncrypted: original.emailEncrypted,
        emailLookupHash: original.emailLookupHash, mobileEncrypted: original.mobileEncrypted,
        mobileLookupHash: original.mobileLookupHash, mobileLastFour: original.mobileLastFour,
      } });
      if (original.profile?.panLookupHash) {
        await tx.userProfile.create({ data: {
          userId: replacement.id, fullName: 'Erasure rollback verification',
          panEncrypted: original.profile.panEncrypted, panLookupHash: original.profile.panLookupHash,
          panLastFour: original.profile.panLastFour,
        } });
      }
      result = { mode: 'rehearsal', cascadesVerified: true, identifiersReusable: true, changesCommitted: false };
      throw rehearsal;
    }

    await tx.auditLog.create({ data: {
      actorUserId: request.processedBy, actorRole: 'VB_ADMIN', applicationId: request.applicationId,
      action: 'PRIVACY_ERASURE_REPAIRED', moduleName: 'privacy', entityType: 'privacy_request',
      entityId: privacyRequestId, eventDetails: { source: 'approved_legacy_request' }, requestId: randomUUID(),
    } });
    result = { mode: 'apply', accountRemoved: true, cascadesVerified: true, identifiersReleased: true };
  }, { timeout: 30000 });
} catch (error) {
  if (error !== rehearsal) throw error;
} finally {
  await prisma.$disconnect();
}
console.log(JSON.stringify(result));
