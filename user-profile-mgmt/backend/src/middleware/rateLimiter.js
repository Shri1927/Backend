import rateLimit from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { redis } from '../config/redis.js';
import { env } from '../config/env.js';

function createStore(prefix) {
  if (env.NODE_ENV === 'test') {
    return undefined; // Use default MemoryStore in isolated unit/API tests
  }
  return new RedisStore({
    sendCommand: (...args) => redis.call(...args),
    prefix,
  });
}

function rateLimitHandler(req, res) {
  return res.status(429).json({
    success: false,
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many requests. Please try again later.',
    },
    requestId: req.id || null,
  });
}

/**
 * General throttling for public auth endpoints (20 req/min per IP).
 */
export const authRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  store: createStore('rl:auth:'),
  handler: rateLimitHandler,
});

/**
 * Strict throttling for OTP requests (10 req/15min per IP).
 */
export const otpIpRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  store: createStore('rl:otp_ip:'),
  handler: rateLimitHandler,
});

/**
 * Login brute-force protection (10 attempts / 15 min per IP).
 */
export const loginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  store: createStore('rl:login:'),
  handler: rateLimitHandler,
});

