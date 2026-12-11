import { Router } from 'express';
import { authenticateAdmin, verifyAdminCsrf } from '../../middleware/adminAuth.js';
import { requireRole, requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import {
  uuidParamSchema,
  createGmailAccountSchema,
  updateGmailAccountSchema,
  createReportSourceSchema,
  updateReportSourceSchema,
  createMappingProfileSchema,
  importJobsQuerySchema,
  paginationQuerySchema,
} from './ingestion.validation.js';
import * as ingestionController from './ingestion.controller.js';

const superAdminIngestRouter = Router();

superAdminIngestRouter.use(authenticateAdmin);
superAdminIngestRouter.use(verifyAdminCsrf);
superAdminIngestRouter.use(requireRole('SUPER_ADMIN'));

superAdminIngestRouter.get(
  '/dashboard',
  requirePermission('ingest.configure'),
  ingestionController.getDashboard,
);

// Gmail Accounts
superAdminIngestRouter.get(
  '/accounts',
  requirePermission('ingest.configure'),
  ingestionController.listAccounts,
);
superAdminIngestRouter.post(
  '/accounts',
  requirePermission('ingest.configure'),
  validate(createGmailAccountSchema),
  ingestionController.createAccount,
);
superAdminIngestRouter.patch(
  '/accounts/:accountId',
  requirePermission('ingest.configure'),
  validate(uuidParamSchema('accountId'), 'params'),
  validate(updateGmailAccountSchema),
  ingestionController.updateAccount,
);
superAdminIngestRouter.post(
  '/accounts/:accountId/test',
  requirePermission('ingest.configure'),
  validate(uuidParamSchema('accountId'), 'params'),
  ingestionController.testAccountConnection,
);

// Report Sources
superAdminIngestRouter.get(
  '/sources',
  requirePermission('ingest.configure'),
  ingestionController.listSources,
);
superAdminIngestRouter.post(
  '/sources',
  requirePermission('ingest.configure'),
  validate(createReportSourceSchema),
  ingestionController.createSource,
);
superAdminIngestRouter.patch(
  '/sources/:sourceId',
  requirePermission('ingest.configure'),
  validate(uuidParamSchema('sourceId'), 'params'),
  validate(updateReportSourceSchema),
  ingestionController.updateSource,
);
superAdminIngestRouter.post(
  '/sources/:sourceId/sync',
  requirePermission('ingest.run'),
  validate(uuidParamSchema('sourceId'), 'params'),
  ingestionController.syncSourceNow,
);

// Field Mappings
superAdminIngestRouter.get(
  '/mappings',
  requirePermission('ingest.configure'),
  ingestionController.listMappings,
);
superAdminIngestRouter.post(
  '/mappings',
  requirePermission('ingest.configure'),
  validate(createMappingProfileSchema),
  ingestionController.createMapping,
);

// Import History & Sanitized Errors
superAdminIngestRouter.get(
  '/jobs',
  requirePermission('ingest.configure'),
  validate(importJobsQuerySchema, 'query'),
  ingestionController.listJobs,
);
superAdminIngestRouter.get(
  '/errors',
  requirePermission('ingest.configure'),
  validate(paginationQuerySchema, 'query'),
  ingestionController.listErrors,
);

export { superAdminIngestRouter };
