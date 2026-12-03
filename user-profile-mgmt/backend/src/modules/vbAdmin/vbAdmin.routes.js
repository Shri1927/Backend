import { Router } from 'express';
import { authenticateAdmin, verifyAdminCsrf } from '../../middleware/adminAuth.js';
import { requireRole, requirePermission, requireAnyPermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import {
  paginationQuerySchema,
  userIdParamSchema,
  reportIdParamSchema,
  supportIdParamSchema,
  requestIdParamSchema,
  dateRangeOptionalSchema,
  dateRangeRequiredSchema,
  recentUsersQuerySchema,
  userDirectoryQuerySchema,
  updateUserProfileSchema,
  sensitiveSearchSchema,
  generateReportSchema,
  supportListQuerySchema,
  createUserSupportSchema,
  updateSupportSchema,
  recoveryAssistanceSchema,
  adminPrivacyListQuerySchema,
  resolvePrivacySchema,
} from './vbAdmin.validation.js';
import * as vbController from './vbAdmin.controller.js';

const vbAdminRouter = Router();

vbAdminRouter.use(authenticateAdmin);
vbAdminRouter.use(verifyAdminCsrf);
vbAdminRouter.use(requireRole('VB_ADMIN'));

// Dashboard (#31–33)
vbAdminRouter.get(
  '/dashboard/summary',
  requirePermission('analytics.view'),
  validate(dateRangeOptionalSchema, 'query'),
  vbController.dashboardSummary,
);
vbAdminRouter.get(
  '/dashboard/registration-trends',
  requirePermission('analytics.view'),
  validate(dateRangeRequiredSchema, 'query'),
  vbController.registrationTrends,
);
vbAdminRouter.get(
  '/dashboard/recent-users',
  requirePermission('users.view'),
  validate(recentUsersQuerySchema, 'query'),
  vbController.recentUsers,
);

// User directory & management (#34–41)
vbAdminRouter.get(
  '/users',
  requirePermission('users.view'),
  validate(userDirectoryQuerySchema, 'query'),
  vbController.listUsers,
);
vbAdminRouter.post(
  '/users/search',
  requireAnyPermission('users.search_pan', 'users.search_contact'),
  validate(sensitiveSearchSchema),
  vbController.searchUsers,
);
vbAdminRouter.get(
  '/users/:userId',
  requirePermission('users.view'),
  validate(userIdParamSchema, 'params'),
  vbController.getUser,
);
vbAdminRouter.patch(
  '/users/:userId',
  requirePermission('users.edit'),
  validate(userIdParamSchema, 'params'),
  validate(updateUserProfileSchema),
  vbController.patchUser,
);
vbAdminRouter.get(
  '/users/:userId/profile-history',
  requirePermission('users.history.view'),
  validate(userIdParamSchema, 'params'),
  validate(paginationQuerySchema, 'query'),
  vbController.userProfileHistory,
);
vbAdminRouter.get(
  '/users/:userId/devices',
  requirePermission('users.devices.view'),
  validate(userIdParamSchema, 'params'),
  validate(paginationQuerySchema, 'query'),
  vbController.userDevices,
);
vbAdminRouter.get(
  '/users/:userId/login-history',
  requirePermission('users.login_history.view'),
  validate(userIdParamSchema, 'params'),
  validate(paginationQuerySchema.merge(dateRangeOptionalSchema), 'query'),
  vbController.userLoginHistory,
);
vbAdminRouter.get(
  '/users/:userId/usage-summary',
  requirePermission('users.usage.view'),
  validate(userIdParamSchema, 'params'),
  validate(dateRangeRequiredSchema, 'query'),
  vbController.userUsageSummary,
);

// Analytics (#42–45)
vbAdminRouter.get(
  '/analytics/overview',
  requirePermission('analytics.view'),
  validate(dateRangeRequiredSchema, 'query'),
  vbController.analyticsOverview,
);
vbAdminRouter.get(
  '/analytics/user-growth',
  requirePermission('analytics.view'),
  validate(dateRangeRequiredSchema, 'query'),
  vbController.analyticsUserGrowth,
);
vbAdminRouter.get(
  '/analytics/platform-distribution',
  requirePermission('analytics.view'),
  validate(dateRangeRequiredSchema, 'query'),
  vbController.analyticsPlatformDistribution,
);
vbAdminRouter.get(
  '/analytics/feature-usage',
  requirePermission('analytics.view'),
  validate(dateRangeRequiredSchema, 'query'),
  vbController.analyticsFeatureUsage,
);

// Reports (#46–47, #95)
vbAdminRouter.post(
  '/reports/generate',
  requirePermission('reports.download'),
  validate(generateReportSchema),
  vbController.generateReport,
);
vbAdminRouter.get(
  '/reports/:reportId',
  requirePermission('reports.download'),
  validate(reportIdParamSchema, 'params'),
  vbController.getReport,
);
vbAdminRouter.get(
  '/reports/:reportId/download',
  requirePermission('reports.download'),
  validate(reportIdParamSchema, 'params'),
  vbController.downloadReport,
);

// Support (#48–51)
vbAdminRouter.get(
  '/support',
  requirePermission('support.manage'),
  validate(supportListQuerySchema, 'query'),
  vbController.listSupport,
);
vbAdminRouter.post(
  '/users/:userId/support',
  requirePermission('support.manage'),
  validate(userIdParamSchema, 'params'),
  validate(createUserSupportSchema),
  vbController.createUserSupport,
);
vbAdminRouter.patch(
  '/support/:supportId',
  requirePermission('support.manage'),
  validate(supportIdParamSchema, 'params'),
  validate(updateSupportSchema),
  vbController.patchSupport,
);
vbAdminRouter.post(
  '/users/:userId/recovery-assistance',
  requirePermission('support.manage'),
  validate(userIdParamSchema, 'params'),
  validate(recoveryAssistanceSchema),
  vbController.recoveryAssistance,
);

// Privacy (#96–97)
vbAdminRouter.get(
  '/privacy/requests',
  requirePermission('privacy.manage'),
  validate(adminPrivacyListQuerySchema, 'query'),
  vbController.listPrivacyRequests,
);
vbAdminRouter.post(
  '/privacy/requests/:requestId/resolve',
  requirePermission('privacy.manage'),
  validate(requestIdParamSchema, 'params'),
  validate(resolvePrivacySchema),
  vbController.resolvePrivacyRequest,
);

export { vbAdminRouter };

