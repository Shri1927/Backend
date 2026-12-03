import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { idempotency } from '../../middleware/idempotency.js';
import { authenticateClient } from '../../middleware/auth.js';
import {
  authRateLimiter,
  otpIpRateLimiter,
  loginRateLimiter,
} from '../../middleware/rateLimiter.js';
import {
  registerRequestOtpSchema,
  verifyOtpSchema,
  resendOtpSchema,
  registerCompleteSchema,
  loginSchema,
  refreshSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
} from './auth.validation.js';
import * as authController from './auth.controller.js';

const authRouter = Router();

// Registration flow (#1–4)
authRouter.post(
  '/register/request-otp',
  otpIpRateLimiter,
  validate(registerRequestOtpSchema),
  authController.registerRequestOtp,
);
authRouter.post(
  '/register/verify-otp',
  authRateLimiter,
  validate(verifyOtpSchema),
  authController.registerVerifyOtp,
);
authRouter.post(
  '/register/resend-otp',
  otpIpRateLimiter,
  validate(resendOtpSchema),
  authController.registerResendOtp,
);
authRouter.post(
  '/register/complete',
  authRateLimiter,
  idempotency('register_complete'),
  validate(registerCompleteSchema),
  authController.registerComplete,
);

// Session & login (#5–7)
authRouter.post(
  '/login',
  loginRateLimiter,
  validate(loginSchema),
  authController.login,
);
authRouter.post(
  '/refresh',
  authRateLimiter,
  validate(refreshSchema),
  authController.refresh,
);
authRouter.post('/logout', authenticateClient, authController.logout);

// Password recovery (#8–11)
authRouter.post(
  '/password/forgot',
  otpIpRateLimiter,
  validate(forgotPasswordSchema),
  authController.forgotPassword,
);
authRouter.post(
  '/password/verify-otp',
  authRateLimiter,
  validate(verifyOtpSchema),
  authController.verifyRecoveryOtp,
);
authRouter.post(
  '/password/resend-otp',
  otpIpRateLimiter,
  validate(resendOtpSchema),
  authController.resendRecoveryOtp,
);
authRouter.post(
  '/password/reset',
  authRateLimiter,
  validate(resetPasswordSchema),
  authController.resetPassword,
);

export { authRouter };

