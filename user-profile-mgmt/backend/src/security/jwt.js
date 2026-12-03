import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

const ALLOWED_ALGORITHM = 'HS256';

/**
 * Sign a short-lived JWT access token with explicit audience and session ID.
 * @param {{ sub: string, sid: string, role: string, appId: string }} payload
 * @param {string} audience - env.JWT_CLIENT_AUDIENCE or env.JWT_ADMIN_AUDIENCE
 * @returns {string}
 */
export function signAccessToken(payload, audience = env.JWT_CLIENT_AUDIENCE) {
  return jwt.sign(
    {
      sid: payload.sid,
      role: payload.role,
      appId: payload.appId,
    },
    env.JWT_SIGNING_KEY,
    {
      algorithm: ALLOWED_ALGORITHM,
      issuer: env.JWT_ISSUER,
      audience,
      subject: payload.sub,
      expiresIn: env.JWT_ACCESS_EXPIRY,
    },
  );
}

/**
 * Verify a JWT access token against strict algorithm, issuer, and audience.
 * @param {string} token
 * @param {string} expectedAudience
 * @returns {jwt.JwtPayload}
 */
export function verifyAccessToken(token, expectedAudience = env.JWT_CLIENT_AUDIENCE) {
  return jwt.verify(token, env.JWT_SIGNING_KEY, {
    algorithms: [ALLOWED_ALGORITHM],
    issuer: env.JWT_ISSUER,
    audience: expectedAudience,
  });
}
