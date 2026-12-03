import { Router } from 'express';
import { authenticateAdmin, verifyAdminCsrf } from '../../middleware/adminAuth.js';
import { requireRole, requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import {
  paginationQuerySchema,
  adminIdParamSchema,
  userIdParamSchema,
  createVbAdminSchema,
  updateVbAdminSchema,
  resetMfaSchema,
  reasonOnlySchema,
  replacePermissionsSchema,
  dateRangeQuerySchema,
  auditLogQuerySchema,
  loginAttemptsQuerySchema,
  securityEventsQuerySchema,
  superAdminUsersQuerySchema,
  revokeSessionsSchema,
  superAdminSupportQuerySchema,
} from './superAdmin.validation.js';
import * as superAdminController from './superAdmin.controller.js';

const superAdminRouter = Router();

superAdminRouter.use(authenticateAdmin);
superAdminRouter.use(verifyAdminCsrf);
superAdminRouter.use(requireRole('SUPER_ADMIN'));

// Dashboard (#52–54)
superAdminRouter.get(
  '/dashboard/summary',
  requirePermission('system.monitor'),
  superAdminController.dashboardSummary,
);
superAdminRouter.get(
  '/dashboard/authentication',
  requirePermission('security.view'),
  validate(dateRangeQuerySchema, 'query'),
  superAdminController.dashboardAuth,
);
superAdminRouter.get(
  '/dashboard/security',
  requirePermission('security.view'),
  validate(dateRangeQuerySchema, 'query'),
  superAdminController.dashboardSecurity,
);

// VB Admin provisioning & management (#55–59, #88)
superAdminRouter.get(
  '/admins',
  requirePermission('admins.manage'),
  validate(paginationQuerySchema, 'query'),
  superAdminController.listAdmins,
);
superAdminRouter.post(
  '/admins',
  requirePermission('admins.manage'),
  validate(createVbAdminSchema),
  superAdminController.createAdmin,
);
superAdminRouter.get(
  '/admins/:adminId',
  requirePermission('admins.manage'),
  validate(adminIdParamSchema, 'params'),
  superAdminController.getAdmin,
);
superAdminRouter.patch(
  '/admins/:adminId',
  requirePermission('admins.manage'),
  validate(adminIdParamSchema, 'params'),
  validate(updateVbAdminSchema),
  superAdminController.patchAdmin,
);
superAdminRouter.post(
  '/admins/:adminId/reset-mfa',
  requirePermission('admins.manage'),
  validate(adminIdParamSchema, 'params'),
  validate(resetMfaSchema),
  superAdminController.resetMfa,
);
superAdminRouter.post(
  '/admins/:adminId/resend-invitation',
  requirePermission('admins.manage'),
  validate(adminIdParamSchema, 'params'),
  validate(reasonOnlySchema),
  superAdminController.resendInvitation,
);

// Roles & permissions (#60–63)
superAdminRouter.get('/roles', requirePermission('permissions.manage'), superAdminController.listRoles);
superAdminRouter.get('/permissions', requirePermission('permissions.manage'), superAdminController.listPermissions);
superAdminRouter.get(
  '/admins/:adminId/permissions',
  requirePermission('permissions.manage'),
  validate(adminIdParamSchema, 'params'),
  superAdminController.getAdminPermissions,
);
superAdminRouter.put(
  '/admins/:adminId/permissions',
  requirePermission('permissions.manage'),
  validate(adminIdParamSchema, 'params'),
  validate(replacePermissionsSchema),
  superAdminController.replaceAdminPermissions,
);

// System health (#64–67)
superAdminRouter.get('/system/sif', requirePermission('system.monitor'), superAdminController.sifOperations);
superAdminRouter.get('/system/health', requirePermission('system.monitor'), superAdminController.systemHealth);
superAdminRouter.get('/system/database', requirePermission('system.monitor'), superAdminController.systemDatabase);
superAdminRouter.get('/system/redis', requirePermission('system.monitor'), superAdminController.systemRedis);
superAdminRouter.get(
  '/system/email',
  requirePermission('system.monitor'),
  validate(dateRangeQuerySchema, 'query'),
  superAdminController.systemEmail,
);
superAdminRouter.get(
  '/system/sms',
  requirePermission('system.monitor'),
  validate(dateRangeQuerySchema, 'query'),
  superAdminController.systemSms,
);

// Audit & security (#68–70)
superAdminRouter.get(
  '/audit-logs',
  requirePermission('audit.view'),
  validate(auditLogQuerySchema, 'query'),
  superAdminController.auditLogs,
);
superAdminRouter.get(
  '/security/login-attempts',
  requirePermission('security.view'),
  validate(loginAttemptsQuerySchema, 'query'),
  superAdminController.loginAttempts,
);
superAdminRouter.get(
  '/security/events',
  requirePermission('security.view'),
  validate(securityEventsQuerySchema, 'query'),
  superAdminController.securityEvents,
);

// Technical diagnostics & support (#71–74)
superAdminRouter.get(
  '/users',
  requirePermission('users.diagnostics'),
  validate(superAdminUsersQuerySchema, 'query'),
  superAdminController.listUsers,
);
superAdminRouter.get(
  '/users/:userId/diagnostics',
  requirePermission('users.diagnostics'),
  validate(userIdParamSchema, 'params'),
  superAdminController.userDiagnostics,
);
superAdminRouter.post(
  '/users/:userId/revoke-sessions',
  requirePermission('sessions.revoke'),
  validate(userIdParamSchema, 'params'),
  validate(revokeSessionsSchema),
  superAdminController.revokeUserSessions,
);
superAdminRouter.get(
  '/support',
  requirePermission('support.technical'),
  validate(superAdminSupportQuerySchema, 'query'),
  superAdminController.supportList,
);

export { superAdminRouter };

