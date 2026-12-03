import { verifyAccessToken } from '../security/jwt.js';
import { env } from '../config/env.js';
import { prisma } from '../config/database.js';
import { AppError } from './errorHandler.js';
import { hasPendingErasure } from '../security/clientAccess.js';

/**
 * Authenticate mobile client Bearer JWT and verify active session.
 * Rejects admin tokens (different audience) and revoked/expired sessions.
 */
export async function authenticateClient(req, _res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AppError('Authentication required.', 401, 'UNAUTHENTICATED');
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new AppError('Authentication required.', 401, 'UNAUTHENTICATED');
    }

    let payload;
    try {
      payload = verifyAccessToken(token, env.JWT_CLIENT_AUDIENCE);
    } catch {
      throw new AppError('Invalid or expired access token.', 401, 'INVALID_TOKEN');
    }

    if (!payload.sub || !payload.sid || !payload.appId || payload.role !== 'CLIENT') {
      throw new AppError('Invalid token claims.', 401, 'INVALID_TOKEN');
    }

    const session = await prisma.userSession.findUnique({
      where: { id: payload.sid },
      select: {
        id: true,
        userId: true,
        applicationId: true,
        deviceId: true,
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
      throw new AppError('Session is invalid or expired.', 401, 'SESSION_REVOKED');
    }

    if (await hasPendingErasure(prisma, payload.sub, payload.appId)) {
      throw new AppError('Session is invalid or expired.', 401, 'SESSION_REVOKED');
    }

    req.user = {
      userId: payload.sub,
      sessionId: payload.sid,
      deviceId: session.deviceId,
      applicationId: payload.appId,
      role: payload.role,
    };

    return next();
  } catch (err) {
    return next(err);
  }
}

