import { Router } from 'express';
import { authenticateClient } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { paginationQuerySchema } from '../users/users.validation.js';
import {
  createPrivacyRequestSchema,
  createConsentSchema,
  legalDocumentsQuerySchema,
} from './privacy.validation.js';
import * as privacyController from './privacy.controller.js';

const privacyClientRouter = Router();
privacyClientRouter.use(authenticateClient);

// #24–26, #98 under /users/me
privacyClientRouter.post(
  '/privacy/requests',
  validate(createPrivacyRequestSchema),
  privacyController.createPrivacyRequest,
);
privacyClientRouter.get(
  '/privacy/requests',
  validate(paginationQuerySchema, 'query'),
  privacyController.listPrivacyRequests,
);
privacyClientRouter.get(
  '/consents',
  validate(paginationQuerySchema, 'query'),
  privacyController.listConsents,
);
privacyClientRouter.post(
  '/consents',
  validate(createConsentSchema),
  privacyController.recordConsent,
);

const legalRouter = Router();
// #86 public legal documents
legalRouter.get(
  '/documents',
  validate(legalDocumentsQuerySchema, 'query'),
  privacyController.listLegalDocuments,
);

export { privacyClientRouter, legalRouter };

