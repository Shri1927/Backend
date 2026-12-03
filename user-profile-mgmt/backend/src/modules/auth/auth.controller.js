import {
  success,
  created,
  accepted,
  noContent,
} from '../../utils/apiResponse.js';
import * as authService from './auth.service.js';

export async function registerRequestOtp(req, res, next) {
  try {
    const data = await authService.requestRegistrationOtp({
      emailAddress: req.body.emailAddress,
      requestId: req.id,
    });
    return accepted(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function registerVerifyOtp(req, res, next) {
  try {
    const data = await authService.verifyRegistrationOtp(req.body);
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function registerResendOtp(req, res, next) {
  try {
    const data = await authService.resendRegistrationOtp({
      challengeId: req.body.challengeId,
      requestId: req.id,
    });
    return accepted(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function registerComplete(req, res, next) {
  try {
    const data = await authService.completeRegistration({
      payload: req.body,
      ipAddress: req.ip,
      requestId: req.id,
    });
    return created(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function login(req, res, next) {
  try {
    const data = await authService.login({
      ...req.body,
      ipAddress: req.ip,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function refresh(req, res, next) {
  try {
    const data = await authService.refreshSession({
      refreshToken: req.body.refreshToken,
      ipAddress: req.ip,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function logout(req, res, next) {
  try {
    await authService.logout({
      userId: req.user.userId,
      sessionId: req.user.sessionId,
      applicationId: req.user.applicationId,
      ipAddress: req.ip,
      requestId: req.id,
    });
    return noContent(res);
  } catch (err) {
    return next(err);
  }
}

export async function forgotPassword(req, res, next) {
  try {
    const data = await authService.forgotPassword({
      identifier: req.body.identifier,
      requestId: req.id,
    });
    return accepted(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function verifyRecoveryOtp(req, res, next) {
  try {
    const data = await authService.verifyRecoveryOtp(req.body);
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function resendRecoveryOtp(req, res, next) {
  try {
    const data = await authService.resendRecoveryOtp({
      challengeId: req.body.challengeId,
      requestId: req.id,
    });
    return accepted(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function resetPassword(req, res, next) {
  try {
    await authService.resetPassword({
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

