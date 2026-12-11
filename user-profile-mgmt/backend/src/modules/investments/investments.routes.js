import { Router } from 'express';
import { authenticateClient } from '../../middleware/auth.js';
import { authenticateAdmin, verifyAdminCsrf } from '../../middleware/adminAuth.js';
import { requireRole, requirePermission } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import {
  clientTransactionsQuerySchema,
  vbImportJobsQuerySchema,
} from './investments.validation.js';
import * as investmentsController from './investments.controller.js';

const clientInvestmentsRouter = Router();
clientInvestmentsRouter.use(authenticateClient);

clientInvestmentsRouter.get('/summary', investmentsController.getMySummary);
clientInvestmentsRouter.get('/folios', investmentsController.getMyFolios);
clientInvestmentsRouter.get(
  '/transactions',
  validate(clientTransactionsQuerySchema, 'query'),
  investmentsController.getMyTransactions,
);

const vbInvestmentsRouter = Router();
vbInvestmentsRouter.use(authenticateAdmin);
vbInvestmentsRouter.use(verifyAdminCsrf);
vbInvestmentsRouter.use(requireRole('VB_ADMIN'));

vbInvestmentsRouter.get(
  '/imports/summary',
  requirePermission('investments.import_view'),
  investmentsController.getVbSummary,
);
vbInvestmentsRouter.get(
  '/imports/jobs',
  requirePermission('investments.import_view'),
  validate(vbImportJobsQuerySchema, 'query'),
  investmentsController.getVbJobs,
);

export { clientInvestmentsRouter, vbInvestmentsRouter };
