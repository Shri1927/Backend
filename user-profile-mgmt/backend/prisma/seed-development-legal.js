import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PrismaClient } from '@prisma/client';

const version = 'dev-sample-v1';
const localHosts = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

async function main() {
  const database = new URL(process.env.DATABASE_URL || '');
  if (process.env.NODE_ENV !== 'development' || !localHosts.has(database.hostname) || database.pathname !== '/sifguru_dev') {
    throw new Error('Sample legal documents can only be seeded in development on the local sifguru_dev database.');
  }
  const origin = new URL(process.env.DEV_LEGAL_ORIGIN || `http://localhost:${process.env.PORT || 4000}`);
  if (origin.protocol !== 'http:' || !localHosts.has(origin.hostname) || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('DEV_LEGAL_ORIGIN must be a local HTTP server origin.');
  }
  const documents = await Promise.all([
    { documentType: 'PRIVACY_NOTICE', file: 'privacy.html' },
    { documentType: 'TERMS_AND_CONDITIONS', file: 'terms.html' },
  ].map(async ({ documentType, file }) => ({
    documentType,
    version,
    documentUrl: `${origin.origin}/api/v1/legal/development/${file}`,
    contentHash: createHash('sha256').update(await readFile(new URL(`../src/development/legal/${file}`, import.meta.url))).digest('hex'),
  })));

  const prisma = new PrismaClient();
  try {
    const app = await prisma.application.findUniqueOrThrow({ where: { applicationCode: 'SIFGURU' }, select: { id: true } });
    const existing = await prisma.legalDocument.findMany({ where: { applicationId: app.id }, select: { version: true } });
    if (existing.some((doc) => !doc.version.startsWith('dev-sample-'))) {
      throw new Error('Existing non-sample legal documents found. Refusing to replace or supersede them.');
    }
    const result = await prisma.$transaction(documents.map((doc) => prisma.legalDocument.upsert({
      where: { applicationId_documentType_version: { applicationId: app.id, documentType: doc.documentType, version } },
      update: {},
      create: { ...doc, applicationId: app.id, effectiveAt: new Date() },
      select: { documentType: true, version: true },
    })));
    console.log(JSON.stringify({ seeded: result, environment: 'local development' }));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
