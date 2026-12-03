import crypto from 'node:crypto';
import { redis } from '../config/redis.js';
import { env } from '../config/env.js';
import { AppError } from './errorHandler.js';

const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60;

/**
 * Optional Idempotency-Key middleware for mutating endpoints.
 * Stores request fingerprint + cached response in Redis.
 * Rejects mismatched payload for same key with 409 Conflict.
 */
export function idempotency(purpose) {
  return async (req, res, next) => {
    const keyHeader = req.headers['idempotency-key'];
    if (!keyHeader || typeof keyHeader !== 'string' || env.NODE_ENV === 'test') {
      return next();
    }

    const actor = req.user?.userId || req.admin?.userId || 'public';
    const redisKey = `idem:${purpose}:${actor}:${keyHeader}`;
    const fingerprint = crypto
      .createHash('sha256')
      .update(JSON.stringify(req.body || {}))
      .digest('hex');

    try {
      const existing = await redis.get(redisKey);
      if (existing) {
        const parsed = JSON.parse(existing);
        if (parsed.fingerprint !== fingerprint) {
          return next(
            new AppError(
              'Idempotency-Key reused with a different request payload.',
              409,
              'IDEMPOTENCY_CONFLICT',
            ),
          );
        }
        return res.status(parsed.statusCode).json(parsed.body);
      }

      const originalJson = res.json.bind(res);
      res.json = (body) => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          redis
            .set(
              redisKey,
              JSON.stringify({ fingerprint, statusCode: res.statusCode, body }),
              'EX',
              IDEMPOTENCY_TTL_SECONDS,
            )
            .catch(() => {});
        }
        return originalJson(body);
      };

      return next();
    } catch {
      return next();
    }
  };
}

