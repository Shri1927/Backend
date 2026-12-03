import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { encrypt, hmac, generateOpaqueToken, hashOpaqueToken } from '../src/security/encryption.js';
import { normalizeEmail, normalizeMobile, normalizeName } from '../src/utils/normalizers.js';

const prisma = new PrismaClient();

/**
 * Operator-controlled CLI script to provision the initial AIKYAM Super Admin.
 * Usage: node prisma/provision-super-admin.js "<Full Name>" "<email>" "<mobile>"
 * Outputs a single-use invitation token to be accepted via POST /api/v1/admin-auth/invitations/accept.
 */
async function main() {
  const [, , rawName, rawEmail, rawMobile] = process.argv;
  if (!rawName || !rawEmail || !rawMobile) {
    console.error('Usage: node prisma/provision-super-admin.js "<Full Name>" "<email>" "<mobile>"');
    process.exit(1);
  }

  const fullName = normalizeName(rawName);
  const emailAddress = normalizeEmail(rawEmail);
  const mobileNumber = normalizeMobile(rawMobile);

  const app = await prisma.application.findUnique({ where: { applicationCode: 'SIFGURU' } });
  const role = await prisma.role.findUnique({ where: { roleCode: 'SUPER_ADMIN' } });

  if (!app || !role) {
    throw new Error('Run prisma/seed.js first to seed SIFGURU application and roles.');
  }

  const adminId = randomUUID();
  const userCode = `SA-${randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase()}`;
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
        emailLookupHash: hmac(emailAddress),
      },
    });

    await tx.userProfile.create({ data: { userId: adminId, fullName } });

    await tx.userRole.create({
      data: { userId: adminId, applicationId: app.id, roleId: role.id },
    });

    await tx.adminInvitation.create({
      data: {
        adminUserId: adminId,
        purpose: 'INVITATION',
        tokenHash: hashOpaqueToken(rawToken),
        createdBy: adminId,
        expiresAt,
      },
    });
  });

  console.log(`Super Admin provisioned (${userCode}).`);
  console.log(`Single-use invitation token (expires ${expiresAt.toISOString()}):`);
  console.log(rawToken);
}

main()
  .catch((err) => {
    console.error('Provisioning failed:', err.message);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());

