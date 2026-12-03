import { checkDatabase, checkRedis } from './health.service.js';

/**
 * GET /health/live — Liveness probe (always returns 200 if process is running).
 */
export function liveness(req, res) {
  res.status(200).json({
    success: true,
    data: { status: 'alive' },
    requestId: req.id ?? null,
  });
}

/**
 * GET /health/ready — Readiness probe (checks PostgreSQL and Redis).
 */
export async function readiness(req, res) {
  const [dbOk, redisOk] = await Promise.all([checkDatabase(), checkRedis()]);

  const isReady = dbOk && redisOk;
  const statusCode = isReady ? 200 : 503;

  res.status(statusCode).json({
    success: isReady,
    data: {
      status: isReady ? 'ready' : 'degraded',
      dependencies: {
        postgresql: dbOk ? 'ok' : 'unreachable',
        redis: redisOk ? 'ok' : 'unreachable',
      },
    },
    requestId: req.id ?? null,
  });
}
