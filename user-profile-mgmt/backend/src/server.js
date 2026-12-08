// Validate environment variables first (fail fast)
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { app } from './app.js';
import { prisma } from './config/database.js';
import { redis } from './config/redis.js';

let server;

/**
 * Graceful shutdown — close HTTP server, database, and Redis.
 */
async function gracefulShutdown(signal) {
  logger.info({ signal }, 'Received shutdown signal, closing gracefully…');

  // Stop accepting new connections
  if (server) {
    server.close(() => {
      logger.info('HTTP server closed');
    });
  }

  try {
    await prisma.$disconnect();
    logger.info('PostgreSQL disconnected');
  } catch (err) {
    logger.error({ err }, 'Error disconnecting PostgreSQL');
  }

  try {
    redis.disconnect();
    logger.info('Redis disconnected');
  } catch (err) {
    logger.error({ err }, 'Error disconnecting Redis');
  }

  process.exit(0);
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

// Start listening
server = app.listen({ port: env.PORT, host: env.HOST }, () => {
  logger.info(
    {
      port: env.PORT,
      env: env.NODE_ENV,
      pid: process.pid,
    },
    `🚀 SIFGuru API server listening on port ${env.PORT} [${env.NODE_ENV}]`,
  );
});
