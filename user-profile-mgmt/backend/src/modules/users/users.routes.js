import { Router } from 'express';
import { authenticateClient } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { otpIpRateLimiter } from '../../middleware/rateLimiter.js';
import {
  paginationQuerySchema,
  updateProfileSchema,
  changePasswordSchema,
  changeMobileRequestSchema,
  changeMobileVerifySchema,
  challengeIdSchema,
  changeEmailRequestSchema,
  verifyEmailSchema,
  updatePreferencesSchema,
  sessionIdParamSchema,
} from './users.validation.js';
import * as usersController from './users.controller.js';

const usersRouter = Router();

// All /users/me routes require authenticated client session
usersRouter.use(authenticateClient);

// Profile (#12–14)
usersRouter.get('/me', usersController.getMe);
usersRouter.patch('/me', validate(updateProfileSchema), usersController.patchMe);
usersRouter.post('/me/change-password', validate(changePasswordSchema), usersController.changePassword);

// Mobile change (#15–17)
usersRouter.post(
  '/me/mobile/request-otp',
  otpIpRateLimiter,
  validate(changeMobileRequestSchema),
  usersController.requestChangeMobile,
);
usersRouter.post(
  '/me/mobile/verify-otp',
  validate(changeMobileVerifySchema),
  usersController.verifyChangeMobile,
);
usersRouter.post(
  '/me/mobile/resend-otp',
  otpIpRateLimiter,
  validate(challengeIdSchema),
  usersController.resendChangeMobile,
);

// Email change & verification (#18–20, #93–94)
usersRouter.post(
  '/me/email/request-verification',
  otpIpRateLimiter,
  validate(changeEmailRequestSchema),
  usersController.requestChangeEmail,
);
usersRouter.post(
  '/me/email/verify',
  validate(verifyEmailSchema),
  usersController.verifyChangeEmail,
);
usersRouter.post(
  '/me/email/resend-verification',
  otpIpRateLimiter,
  validate(challengeIdSchema),
  usersController.resendChangeEmail,
);
usersRouter.post(
  '/me/email/verify-current/request',
  otpIpRateLimiter,
  usersController.requestVerifyCurrentEmail,
);
usersRouter.post(
  '/me/email/verify-current',
  validate(verifyEmailSchema),
  usersController.verifyCurrentEmail,
);

// Sessions & devices (#21–23)
usersRouter.get('/me/sessions', validate(paginationQuerySchema, 'query'), usersController.listSessions);
usersRouter.delete(
  '/me/sessions/:sessionId',
  validate(sessionIdParamSchema, 'params'),
  usersController.revokeSession,
);
usersRouter.delete('/me/sessions', usersController.revokeAllSessions);

// Preferences (#29–30)
usersRouter.get('/me/preferences', usersController.getPreferences);
usersRouter.patch('/me/preferences', validate(updatePreferencesSchema), usersController.patchPreferences);

export { usersRouter };

