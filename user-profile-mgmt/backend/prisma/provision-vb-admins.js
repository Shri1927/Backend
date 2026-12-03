import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { encrypt, hmac, generateOpaqueToken, hashOpaqueToken } from '../src/security/encryption.js';
import { normalizeEmail, normalizeMobile, normalizeName } from '../src/utils/normalizers.js';

const prisma = new PrismaClient();

const DEFAULT_VB_ADMINS = [
  { fullName: 'VB Admin 1', email: 'vbadmin1@sifguru.in', mobile: '+919000000001' },
  { fullName: 'VB Admin 2', email: 'vbadmin2@sifguru.in', mobile: '+919000000002' },
  { fullName: 'VB Admin 3', email: 'vbadmin3@sifguru.in', mobile: '+919000000003' },
  { fullName: 'VB Admin 4', email: 'vbadmin4@sifguru.in', mobile: '+919000000004' },
];

async function main() {
  const app = await prisma.application.findUnique({ where: { applicationCode: 'SIFGURU' } });
  const vbRole = await prisma.role.findUnique({ where: { roleCode: 'VB_ADMIN' } });

  if (!app || !vbRole) {
    throw new Error('Run prisma/seed.js first to seed SIFGURU application and roles.');
  }

  const superAdminRole = await prisma.userRole.findFirst({
    where: { applicationId: app.id, role: { roleCode: 'SUPER_ADMIN' } },
    select: { userId: true },
  });
  const createdBy = superAdminRole?.userId || null;

  for (const item of DEFAULT_VB_ADMINS) {
    const fullName = normalizeName(item.fullName);
    const emailAddress = normalizeEmail(item.email);
    const mobileNumber = normalizeMobile(item.mobile);
    const emailHash = hmac(emailAddress);

    const existing = await prisma.user.findUnique({ where: { emailLookupHash: emailHash } });
    if (existing) {
      console.log(`${emailAddress}: already exists (${existing.userCode})`);
      continue;
    }

    const adminId = randomUUID();
    const userCode = `VBA-${randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase()}`;
    const rawToken = generateOpaqueToken(32);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    await prisma.$transaction(async (tx) => {
      await tx.user.create({
        data: {
          id: adminId,
          userCode,
          mobileEncrypted: encrypt(mobileNumber),
          mobileLookupHash: hmac(mobileNumber),
          mobileLastFour: mobileNumber.slice(-4),
          emailEncrypted: encrypt(emailAddress),
          emailLookupHash: emailHash,
        },
      });

      await tx.userProfile.create({ data: { userId: adminId, fullName } });

      await tx.userRole.create({
        data: {
          userId: adminId,
          applicationId: app.id,
          roleId: vbRole.id,
          assignedBy: createdBy,
        },
      });

      await tx.adminInvitation.create({
        data: {
          adminUserId: adminId,
          purpose: 'INVITATION',
          tokenHash: hashOpaqueToken(rawToken),
          createdBy: createdBy || adminId,
          expiresAt,
        },
      });
    });

    console.log(`${emailAddress} (${userCode}) -> invitationToken: ${rawToken}`);
  }
}

main()
  .catch((err) => {
    console.error('Provisioning VB admins failed:', err.message);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

