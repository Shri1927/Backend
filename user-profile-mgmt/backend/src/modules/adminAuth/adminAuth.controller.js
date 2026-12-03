import { env } from "../../config/env.js";
import {
  ADMIN_ACCESS_COOKIE,
  ADMIN_REFRESH_COOKIE,
  ADMIN_CSRF_COOKIE,
} from "../../middleware/adminAuth.js";
import { success, accepted, noContent } from "../../utils/apiResponse.js";
import * as adminAuthService from "./adminAuth.service.js";

function setAdminCookies(res, { accessToken, refreshToken, csrfToken }) {
  const isProd = env.NODE_ENV === "production";

  res.cookie(ADMIN_ACCESS_COOKIE, accessToken, {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    maxAge: 15 * 60 * 1000,
    path: "/",
  });

  res.cookie(ADMIN_REFRESH_COOKIE, refreshToken, {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    maxAge: 8 * 60 * 60 * 1000,
    path: "/api/v1/admin-auth",
  });

  res.cookie(ADMIN_CSRF_COOKIE, csrfToken, {
    httpOnly: false, // Readable by SPA to echo in X-CSRF-Token header
    secure: isProd,
    sameSite: "lax",
    maxAge: 8 * 60 * 60 * 1000,
    path: "/",
  });
}

function clearAdminCookies(res) {
  res.clearCookie(ADMIN_ACCESS_COOKIE, { path: "/" });
  res.clearCookie(ADMIN_REFRESH_COOKIE, { path: "/api/v1/admin-auth" });
  res.clearCookie(ADMIN_CSRF_COOKIE, { path: "/" });
}

export async function login(req, res, next) {
  try {
    const data = await adminAuthService.adminLogin({
      emailAddress: req.body.emailAddress,
      password: req.body.password,
      ipAddress: req.ip,
      requestId: req.id,
    });
    if (data.tokens) {
      setAdminCookies(res, data.tokens);
      return success(res, {
        admin: data.admin,
        nextStep: "AUTHENTICATED",
        expiresIn: data.tokens.expiresIn,
      });
    }
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function mfaSetup(req, res, next) {
  try {
    const data = await adminAuthService.setupMfa({
      challengeId: req.body.challengeId,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function mfaVerify(req, res, next) {
  try {
    const { admin, tokens } = await adminAuthService.verifyMfa({
      challengeId: req.body.challengeId,
      totpCode: req.body.totpCode,
      ipAddress: req.ip,
      requestId: req.id,
    });
    setAdminCookies(res, tokens);
    return success(res, {
      admin,
      expiresIn: tokens.expiresIn,
    });
  } catch (err) {
    return next(err);
  }
}

export async function refresh(req, res, next) {
  try {
    const refreshToken = req.cookies?.[ADMIN_REFRESH_COOKIE];
    const tokens = await adminAuthService.refreshAdminSession({
      refreshToken,
      ipAddress: req.ip,
    });
    setAdminCookies(res, tokens);
    return success(res, { expiresIn: tokens.expiresIn });
  } catch (err) {
    return next(err);
  }
}

export async function logout(req, res, next) {
  try {
    await adminAuthService.logoutAdmin({
      userId: req.admin.userId,
      sessionId: req.admin.sessionId,
      applicationId: req.admin.applicationId,
      role: req.admin.role,
      ipAddress: req.ip,
      requestId: req.id,
    });
    clearAdminCookies(res);
    return noContent(res);
  } catch (err) {
    return next(err);
  }
}

export async function me(req, res, next) {
  try {
    const data = await adminAuthService.getAdminMe({
      userId: req.admin.userId,
      applicationId: req.admin.applicationId,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function changePassword(req, res, next) {
  try {
    await adminAuthService.changeAdminPassword({
      userId: req.admin.userId,
      applicationId: req.admin.applicationId,
      role: req.admin.role,
      currentPassword: req.body.currentPassword,
      newPassword: req.body.newPassword,
      ipAddress: req.ip,
      requestId: req.id,
    });
    clearAdminCookies(res);
    return noContent(res);
  } catch (err) {
    return next(err);
  }
}

export async function acceptInvitation(req, res, next) {
  try {
    const data = await adminAuthService.acceptInvitation({
      invitationToken: req.body.invitationToken,
      password: req.body.password,
      ipAddress: req.ip,
      requestId: req.id,
    });
    if (data.tokens) {
      setAdminCookies(res, data.tokens);
      return success(res, {
        admin: data.admin,
        nextStep: "AUTHENTICATED",
        expiresIn: data.tokens.expiresIn,
      });
    }
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function forgotPassword(req, res, next) {
  try {
    await adminAuthService.forgotAdminPassword({
      emailAddress: req.body.emailAddress,
      requestId: req.id,
    });
    return accepted(res, { accepted: true });
  } catch (err) {
    return next(err);
  }
}

export async function resetPassword(req, res, next) {
  try {
    await adminAuthService.resetAdminPassword({
      resetToken: req.body.resetToken,
      password: req.body.password,
      ipAddress: req.ip,
      requestId: req.id,
    });
    return noContent(res);
  } catch (err) {
    return next(err);
  }
}

export async function mfaRecovery(req, res, next) {
  try {
    const data = await adminAuthService.recoverMfa({
      challengeId: req.body.challengeId,
      recoveryCode: req.body.recoveryCode,
      ipAddress: req.ip,
      requestId: req.id,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function reauthenticate(req, res, next) {
  try {
    const data = await adminAuthService.reauthenticateAdmin({
      userId: req.admin.userId,
      sessionId: req.admin.sessionId,
      password: req.body.password,
      totpCode: req.body.totpCode,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}
