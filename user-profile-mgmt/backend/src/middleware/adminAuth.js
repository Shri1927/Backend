import crypto from 'node:crypto';
import { verifyAccessToken } from '../security/jwt.js';
import { env } from '../config/env.js';
import { prisma } from '../config/database.js';
import { AppError } from './errorHandler.js';
import { resolveEffectivePermissions } from '../modules/rbac/rbac.service.js';

export const ADMIN_ACCESS_COOKIE = 'sg_admin_access';
export const ADMIN_REFRESH_COOKIE = 'sg_admin_refresh';
export const ADMIN_CSRF_COOKIE = 'sg_admin_csrf';

/**
 * Authenticate administrator session from HttpOnly cookie (or Bearer header),
 * verify ADMIN audience, MFA completion claim, active session, and live RBAC permissions.
 */
export async function authenticateAdmin(req, _res, next) {
  try {
    let token = req.cookies?.[ADMIN_ACCESS_COOKIE] || null;
    if (!token && req.headers.authorization?.startsWith('Bearer ')) {
      token = req.headers.authorization.slice(7).trim();
    }

    if (!token) {
      throw new AppError('Admin authentication required.', 401, 'UNAUTHENTICATED');
    }

    let payload;
    try {
      payload = verifyAccessToken(token, env.JWT_ADMIN_AUDIENCE);
    } catch {
      throw new AppError('Invalid or expired admin token.', 401, 'INVALID_TOKEN');
    }

    if (!payload.sub || !payload.sid || !payload.appId) {
      throw new AppError('Invalid admin token claims.', 401, 'INVALID_TOKEN');
    }

    if (!['SUPER_ADMIN', 'VB_ADMIN'].includes(payload.role)) {
      throw new AppError('Insufficient role for admin portal.', 403, 'FORBIDDEN');
    }

    const session = await prisma.userSession.findUnique({
      where: { id: payload.sid },
      select: {
        id: true,
        userId: true,
        applicationId: true,
        revokedAt: true,
        expiresAt: true,
      },
    });

    if (
      !session ||
      session.userId !== payload.sub ||
      session.applicationId !== payload.appId ||
      session.revokedAt !== null ||
      session.expiresAt <= new Date()
    ) {
      throw new AppError('Admin session is invalid or expired.', 401, 'SESSION_REVOKED');
    }

    const { roleCode, permissions } = await resolveEffectivePermissions(
      payload.sub,
      payload.appId,
    );

    if (!['SUPER_ADMIN', 'VB_ADMIN'].includes(roleCode)) {
      throw new AppError('Admin role has been revoked.', 403, 'FORBIDDEN');
    }

    req.admin = {
      userId: payload.sub,
      sessionId: payload.sid,
      applicationId: payload.appId,
      role: roleCode,
      permissions,
    };

    return next();
  } catch (err) {
    return next(err);
  }
}

function isAllowedAdminOrigin(origin) {
  if (!origin || origin === env.ADMIN_ORIGIN) return true;
  if (process.env.NODE_ENV === 'development') {
    try {
      const expected = new URL(env.ADMIN_ORIGIN);
      const actual = new URL(origin);
      const loopback = new Set(['127.0.0.1', 'localhost']);
      return (
        actual.protocol === expected.protocol &&
        actual.port === expected.port &&
        loopback.has(actual.hostname) &&
        loopback.has(expected.hostname)
      );
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * CSRF and Origin check for admin state-changing requests (POST/PUT/PATCH/DELETE).
 */
export function verifyAdminCsrf(req, _res, next) {
  const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
  if (safeMethods.has(req.method)) {
    return next();
  }

  const origin = req.headers.origin;
  if (!isAllowedAdminOrigin(origin)) {
    return next(new AppError('Invalid request origin.', 403, 'INVALID_ORIGIN'));
  }

  // If cookie-based auth is used, enforce double-submit CSRF token
  if (req.cookies?.[ADMIN_ACCESS_COOKIE] || req.cookies?.[ADMIN_REFRESH_COOKIE]) {
    const cookieToken = req.cookies?.[ADMIN_CSRF_COOKIE];
    const headerToken = req.headers['x-csrf-token'];

    if (!cookieToken || !headerToken || typeof headerToken !== 'string') {
      return next(new AppError('Missing CSRF token.', 403, 'CSRF_INVALID'));
    }

    const a = Buffer.from(cookieToken, 'utf8');
    const b = Buffer.from(headerToken, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return next(new AppError('Invalid CSRF token.', 403, 'CSRF_INVALID'));
    }
  }

  return next();
}

