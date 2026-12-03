import { prisma } from '../../config/database.js';
import { redis } from '../../config/redis.js';

/**
 * Check PostgreSQL connectivity.
 * @returns {Promise<boolean>}
 */
export async function checkDatabase() {
  try {
    await prisma.$queryRawUnsafe('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

/**
 * Check Redis connectivity.
 * @returns {Promise<boolean>}
 */
export async function checkRedis() {
  try {
    const pong = await redis.ping();
    return pong === 'PONG';
  } catch {
    return false;
  }
}
