import { prisma } from '../../config/database.js';
import { redis } from '../../config/redis.js';
import { env } from '../../config/env.js';

const PERM_CACHE_TTL_SECONDS = 300;

// Permissions reserved exclusively for SUPER_ADMIN (cannot be delegated to VB_ADMIN)
export const SUPER_ADMIN_ONLY_PERMISSIONS = new Set([
  'admins.manage',
  'permissions.manage',
  'system.monitor',
  'security.view',
  'sessions.revoke',
  'users.diagnostics',
  'support.technical',
  'ingest.configure',
  'ingest.run',
]);

function cacheKey(userId, applicationId) {
  return `rbac:perms:${applicationId}:${userId}`;
}

/**
 * Pure merge helper: computes effective permissions from role grants and user overrides.
 * Explicit deny (isAllowed === false) always wins; role ceiling blocks non-delegable permissions for VB_ADMIN.
 *
 * @param {string} roleCode
 * @param {string[]} rolePermissionCodes
 * @param {Array<{ code: string, isAllowed: boolean }>} userOverrides
 * @returns {Array<{ code: string, allowed: boolean, source: 'role'|'override' }>}
 */
export function computeEffectivePermissions(roleCode, rolePermissionCodes, userOverrides = []) {
  const map = new Map();

  for (const code of rolePermissionCodes) {
    if (roleCode !== 'SUPER_ADMIN' && SUPER_ADMIN_ONLY_PERMISSIONS.has(code)) {
      continue;
    }
    map.set(code, { code, allowed: true, source: 'role' });
  }

  for (const ov of userOverrides) {
    if (roleCode !== 'SUPER_ADMIN' && SUPER_ADMIN_ONLY_PERMISSIONS.has(ov.code)) {
      continue;
    }
    const existing = map.get(ov.code);
    // Explicit deny always wins
    if (existing && existing.allowed === false) continue;
    map.set(ov.code, {
      code: ov.code,
      allowed: Boolean(ov.isAllowed),
      source: 'override',
    });
  }

  return Array.from(map.values()).sort((a, b) => a.code.localeCompare(b.code));
}

/**
 * Resolve live effective permissions for an admin user in an application (Redis-cached).
 * @param {string} userId
 * @param {string} applicationId
 */
export async function resolveEffectivePermissions(userId, applicationId) {
  const key = cacheKey(userId, applicationId);

  if (env.NODE_ENV !== 'test') {
    try {
      const cached = await redis.get(key);
      if (cached) {
        return JSON.parse(cached);
      }
    } catch {
      // Fallback to DB if Redis cache read fails
    }
  }

  const userRole = await prisma.userRole.findUnique({
    where: { userId_applicationId: { userId, applicationId } },
    include: {
      role: {
        include: {
          rolePermissions: {
            include: { permission: { select: { permissionCode: true } } },
          },
        },
      },
      userPermissions: {
        include: { permission: { select: { permissionCode: true } } },
      },
    },
  });

  if (!userRole) {
    return { roleCode: null, permissions: [] };
  }

  const roleCode = userRole.role.roleCode;
  const rolePermissionCodes = userRole.role.rolePermissions.map(
    (rp) => rp.permission.permissionCode,
  );
  const userOverrides = userRole.userPermissions.map((up) => ({
    code: up.permission.permissionCode,
    isAllowed: up.isAllowed,
  }));

  const permissions = computeEffectivePermissions(
    roleCode,
    rolePermissionCodes,
    userOverrides,
  );

  const result = { roleCode, permissions };

  if (env.NODE_ENV !== 'test') {
    try {
      await redis.set(key, JSON.stringify(result), 'EX', PERM_CACHE_TTL_SECONDS);
    } catch {
      // Non-fatal cache write error
    }
  }

  return result;
}

/**
 * Invalidate cached permissions for a user immediately after permission/role changes.
 */
export async function invalidatePermissionCache(userId, applicationId) {
  if (env.NODE_ENV === 'test') return;
  try {
    await redis.del(cacheKey(userId, applicationId));
  } catch {
    // Non-fatal
  }
}

export function hasPermission(permissions, requiredCode) {
  return permissions.some((p) => p.code === requiredCode && p.allowed === true);
}

export function hasAnyPermission(permissions, requiredCodes) {
  return requiredCodes.some((code) => hasPermission(permissions, code));
}

