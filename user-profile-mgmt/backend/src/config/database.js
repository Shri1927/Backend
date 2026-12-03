import { PrismaClient } from '@prisma/client';
import { env } from './env.js';

const logConfig = {
  development: ['query', 'info', 'warn', 'error'],
  staging: ['info', 'warn', 'error'],
  production: ['warn', 'error'],
};

const prisma = new PrismaClient({
  log: logConfig[env.NODE_ENV] || logConfig.production,
});

export { prisma };
