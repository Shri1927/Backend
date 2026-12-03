import { AppError } from './errorHandler.js';
import { hasPermission, hasAnyPermission } from '../modules/rbac/rbac.service.js';

/**
 * Require one of the specified admin roles.
 * @param  {...('SUPER_ADMIN'|'VB_ADMIN')} allowedRoles
 */
export function requireRole(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.admin || !allowedRoles.includes(req.admin.role)) {
      return next(new AppError('Forbidden: insufficient role.', 403, 'FORBIDDEN'));
    }
    return next();
  };
}

/**
 * Require ALL specified permission codes (deny by default).
 * @param  {...string} requiredPermissions
 */
export function requirePermission(...requiredPermissions) {
  return (req, _res, next) => {
    if (!req.admin) {
      return next(new AppError('Authentication required.', 401, 'UNAUTHENTICATED'));
    }

    const missing = requiredPermissions.filter(
      (code) => !hasPermission(req.admin.permissions, code),
    );
    if (missing.length > 0) {
      return next(
        new AppError('Forbidden: missing required permission.', 403, 'PERMISSION_DENIED'),
      );
    }

    return next();
  };
}

/**
 * Require AT LEAST ONE of the specified permission codes.
 * @param  {...string} anyPermissions
 */
export function requireAnyPermission(...anyPermissions) {
  return (req, _res, next) => {
    if (!req.admin) {
      return next(new AppError('Authentication required.', 401, 'UNAUTHENTICATED'));
    }

    if (!hasAnyPermission(req.admin.permissions, anyPermissions)) {
      return next(
        new AppError('Forbidden: missing required permission.', 403, 'PERMISSION_DENIED'),
      );
    }

    return next();
  };
}

