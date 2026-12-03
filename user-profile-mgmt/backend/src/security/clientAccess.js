/** Serialize deletion initiation with creation/rotation of client sessions. */
export async function lockClientIdentity(tx, userId) {
  await tx.$queryRaw`SELECT id FROM identity.users WHERE id = ${userId}::uuid FOR UPDATE`;
}

/** Existing verified deletion requests also disable access without a backfill. */
export async function hasPendingErasure(db, userId, applicationId) {
  return Boolean(await db.privacyRequest.findFirst({
    where: { userId, applicationId, requestType: 'DELETION', completedAt: null },
    select: { id: true },
  }));
}
