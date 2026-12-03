import { Router } from "express";
import { env } from "../../config/env.js";
import { success } from "../../utils/apiResponse.js";
import { validate } from "../../middleware/validate.js";
import {
  authenticateAdmin,
  verifyAdminCsrf,
} from "../../middleware/adminAuth.js";
import {
  authRateLimiter,
  loginRateLimiter,
} from "../../middleware/rateLimiter.js";
import {
  adminLoginSchema,
  mfaSetupSchema,
  mfaVerifySchema,
  mfaRecoverySchema,
  acceptInvitationSchema,
  adminForgotPasswordSchema,
  adminResetPasswordSchema,
  adminChangePasswordSchema,
  reauthenticateSchema,
} from "./adminAuth.validation.js";
import * as adminAuthController from "./adminAuth.controller.js";

const adminAuthRouter = Router();

// Pre-MFA & public admin auth endpoints
adminAuthRouter.get("/settings", (_req, res) =>
  success(res, { mfaRequired: env.ADMIN_MFA_ENABLED }),
);
adminAuthRouter.post(
  "/login",
  loginRateLimiter,
  validate(adminLoginSchema),
  adminAuthController.login,
);
adminAuthRouter.post(
  "/mfa/setup",
  authRateLimiter,
  validate(mfaSetupSchema),
  adminAuthController.mfaSetup,
);
adminAuthRouter.post(
  "/mfa/verify",
  authRateLimiter,
  validate(mfaVerifySchema),
  adminAuthController.mfaVerify,
);
adminAuthRouter.post(
  "/mfa/recovery",
  authRateLimiter,
  validate(mfaRecoverySchema),
  adminAuthController.mfaRecovery,
);
adminAuthRouter.post(
  "/invitations/accept",
  authRateLimiter,
  validate(acceptInvitationSchema),
  adminAuthController.acceptInvitation,
);
adminAuthRouter.post(
  "/password/forgot",
  authRateLimiter,
  validate(adminForgotPasswordSchema),
  adminAuthController.forgotPassword,
);
adminAuthRouter.post(
  "/password/reset",
  authRateLimiter,
  validate(adminResetPasswordSchema),
  adminAuthController.resetPassword,
);

// Cookie-authenticated refresh (CSRF protected)
adminAuthRouter.post("/refresh", verifyAdminCsrf, adminAuthController.refresh);

// MFA-complete admin session endpoints
adminAuthRouter.use(authenticateAdmin);
adminAuthRouter.use(verifyAdminCsrf);

adminAuthRouter.post("/logout", adminAuthController.logout);
adminAuthRouter.get("/me", adminAuthController.me);
adminAuthRouter.post(
  "/change-password",
  validate(adminChangePasswordSchema),
  adminAuthController.changePassword,
);
adminAuthRouter.post(
  "/reauthenticate",
  validate(reauthenticateSchema),
  adminAuthController.reauthenticate,
);

export { adminAuthRouter };
