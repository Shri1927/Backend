import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PrismaClient } from '@prisma/client';
import { publicUrls } from '../src/config/publicUrls.js';

const prisma = new PrismaClient();

const PERMISSIONS = [
  // User management
  { code: 'users.view', name: 'View Users', module: 'users', description: 'View user directory and basic summaries' },
  { code: 'users.search_pan', name: 'Search Exact PAN', module: 'users', description: 'Search users by exact PAN HMAC' },
  { code: 'users.search_contact', name: 'Search Contact', module: 'users', description: 'Search users by exact mobile or email HMAC' },
  { code: 'users.view_personal_details', name: 'View Personal Details', module: 'users', description: 'View user personal details' },
  { code: 'users.contact.view', name: 'View Contact Details', module: 'users', description: 'View unmasked mobile/email' },
  { code: 'users.dob.view', name: 'View DOB', module: 'users', description: 'View user date of birth' },
  { code: 'users.edit', name: 'Edit User Profile', module: 'users', description: 'Edit authorized user profile fields' },
  { code: 'users.export', name: 'Export User Data', module: 'users', description: 'Export personal user records' },
  { code: 'users.history.view', name: 'View Profile History', module: 'users', description: 'View profile change history' },
  { code: 'users.devices.view', name: 'View User Devices', module: 'users', description: 'View user devices' },
  { code: 'users.login_history.view', name: 'View Login History', module: 'users', description: 'View user login history' },
  { code: 'users.usage.view', name: 'View Usage Summary', module: 'users', description: 'View user coarse usage summary' },
  { code: 'users.diagnostics', name: 'User Technical Diagnostics', module: 'users', description: 'View masked technical diagnostics' },

  // Analytics & reports
  { code: 'analytics.view', name: 'View Analytics', module: 'analytics', description: 'View aggregate analytics dashboards' },
  { code: 'reports.download', name: 'Download Reports', module: 'reports', description: 'Generate and download aggregate reports' },

  // Admin & RBAC
  { code: 'admins.manage', name: 'Manage VB Admins', module: 'admins', description: 'Provision and manage VB administrator accounts' },
  { code: 'permissions.manage', name: 'Manage Permissions', module: 'rbac', description: 'Manage role defaults and permission overrides' },

  // Support & privacy
  { code: 'support.manage', name: 'Manage Business Support', module: 'support', description: 'View and manage client support records' },
  { code: 'support.technical', name: 'Technical Support', module: 'support', description: 'View escalated technical support records' },
  { code: 'privacy.manage', name: 'Manage Privacy Requests', module: 'privacy', description: 'Process client privacy access/correction/erasure requests' },

  // Security, audit, system
  { code: 'audit.view', name: 'View Audit Logs', module: 'audit', description: 'View system audit logs' },
  { code: 'system.monitor', name: 'Monitor System Health', module: 'system', description: 'View system health, DB, Redis, SMS metrics' },
  { code: 'security.view', name: 'View Security Events', module: 'security', description: 'View login attempts and security events' },
  { code: 'sessions.revoke', name: 'Revoke User Sessions', module: 'sessions', description: 'Revoke user sessions for security' },

  // Investment ingestion & oversight
  { code: 'ingest.configure', name: 'Configure Gmail Ingestion', module: 'ingest', description: 'Manage Gmail accounts, report sources, ZIP passwords, and mappings' },
  { code: 'ingest.run', name: 'Run Ingestion Sync', module: 'ingest', description: 'Trigger manual sync and retry failed import jobs' },
  { code: 'investments.import_view', name: 'View Import Summaries', module: 'investments', description: 'View sanitized investment import job metrics and statuses' },
  { code: 'investments.view', name: 'View Client Investments', module: 'investments', description: 'View authorized client folio and transaction summaries' },
];

const ROLE_DEFINITIONS = [
  {
    code: 'SUPER_ADMIN',
    name: 'Super Admin',
    description: 'AIKYAM technical administrator for system security, monitoring, and VB admin provisioning',
    permissions: [
      'admins.manage',
      'permissions.manage',
      'system.monitor',
      'security.view',
      'audit.view',
      'users.diagnostics',
      'sessions.revoke',
      'support.technical',
      'ingest.configure',
      'ingest.run',
      'investments.import_view',
    ],
  },
  {
    code: 'VB_ADMIN',
    name: 'VB Admin',
    description: 'VB business administrator for user directory, analytics, reports, and support',
    permissions: [
      'users.view',
      'users.search_pan',
      'users.search_contact',
      'users.edit',
      'users.history.view',
      'users.devices.view',
      'users.login_history.view',
      'users.usage.view',
      'analytics.view',
      'reports.download',
      'support.manage',
      'investments.import_view',
      'investments.view',
    ],
  },
  {
    code: 'CLIENT',
    name: 'Client',
    description: 'SIFGuru mobile application end user',
    permissions: [],
  },
];

async function main() {
  console.log('Seeding SIFGuru identity database...');

  // 1. Seed SIFGuru application
  const app = await prisma.application.upsert({
    where: { applicationCode: 'SIFGURU' },
    update: {
      applicationName: 'SIFGuru',
      description: 'SIFGuru Mutual Fund & SIF Research Mobile Application',
    },
    create: {
      applicationCode: 'SIFGURU',
      applicationName: 'SIFGuru',
      description: 'SIFGuru Mutual Fund & SIF Research Mobile Application',
    },
  });
  console.log(`Seeded application: ${app.applicationCode} (${app.id})`);

  // 2. Seed permissions
  const permMap = new Map();
  for (const perm of PERMISSIONS) {
    const upserted = await prisma.permission.upsert({
      where: { permissionCode: perm.code },
      update: {
        permissionName: perm.name,
        moduleName: perm.module,
        description: perm.description,
      },
      create: {
        permissionCode: perm.code,
        permissionName: perm.name,
        moduleName: perm.module,
        description: perm.description,
      },
    });
    permMap.set(perm.code, upserted.id);
  }
  console.log(`Seeded ${PERMISSIONS.length} permissions`);

  // 3. Seed roles & role_permissions
  for (const roleDef of ROLE_DEFINITIONS) {
    const role = await prisma.role.upsert({
      where: { roleCode: roleDef.code },
      update: {
        roleName: roleDef.name,
        description: roleDef.description,
      },
      create: {
        roleCode: roleDef.code,
        roleName: roleDef.name,
        description: roleDef.description,
      },
    });

    for (const permCode of roleDef.permissions) {
      const permissionId = permMap.get(permCode);
      if (!permissionId) continue;

      await prisma.rolePermission.upsert({
        where: {
          roleId_permissionId: {
            roleId: role.id,
            permissionId,
          },
        },
        update: {},
        create: {
          roleId: role.id,
          permissionId,
        },
      });
    }
    console.log(`Seeded role ${role.roleCode} with ${roleDef.permissions.length} permissions`);
  }

  // 4. Seed baseline legal documents if none are published yet
  const existingDocs = await prisma.legalDocument.findMany({
    where: { applicationId: app.id },
    select: { version: true },
  });
  const hasPublishedDocs = existingDocs.some((d) => !d.version.startsWith('dev-sample-'));
  if (!hasPublishedDocs) {
    const publicApiBase = (process.env.PUBLIC_BASE_URL
      ? publicUrls(process.env.PUBLIC_BASE_URL).PUBLIC_API_URL
      : process.env.PUBLIC_API_URL || 'https://187.127.178.97:8443/api/v1').replace(/\/+$/, '');
    const version = '1.0';
    for (const { documentType, file } of [
      { documentType: 'PRIVACY_NOTICE', file: 'privacy.html' },
      { documentType: 'TERMS_AND_CONDITIONS', file: 'terms.html' },
    ]) {
      const content = await readFile(new URL(`../src/legal/${file}`, import.meta.url));
      const contentHash = createHash('sha256').update(content).digest('hex');
      await prisma.legalDocument.upsert({
        where: {
          applicationId_documentType_version: {
            applicationId: app.id,
            documentType,
            version,
          },
        },
        update: {},
        create: {
          applicationId: app.id,
          documentType,
          version,
          documentUrl: `${publicApiBase}/legal/pages/${file}`,
          contentHash,
          effectiveAt: new Date(),
        },
      });
    }
    console.log('Seeded baseline legal documents (PRIVACY_NOTICE, TERMS_AND_CONDITIONS v1.0)');
  }

  console.log('Seed completed successfully.');
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

