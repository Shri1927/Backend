import { success, accepted, noContent, paginated } from '../../utils/apiResponse.js';
import * as usersService from './users.service.js';

export async function getMe(req, res, next) {
  try {
    const data = await usersService.getOwnProfile(req.user.userId);
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function patchMe(req, res, next) {
  try {
    const data = await usersService.updateOwnProfile({
      userId: req.user.userId,
      applicationId: req.user.applicationId,
      fullName: req.body.fullName,
      ipAddress: req.ip,
      requestId: req.id,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function changePassword(req, res, next) {
  try {
    await usersService.changePassword({
      userId: req.user.userId,
      sessionId: req.user.sessionId,
      applicationId: req.user.applicationId,
      currentPassword: req.body.currentPassword,
      newPassword: req.body.newPassword,
      ipAddress: req.ip,
      requestId: req.id,
    });
    return noContent(res);
  } catch (err) {
    return next(err);
  }
}

export async function requestChangeMobile(req, res, next) {
  try {
    const data = await usersService.requestChangeMobileOtp({
      userId: req.user.userId,
      applicationId: req.user.applicationId,
      newMobileNumber: req.body.newMobileNumber,
      currentPassword: req.body.currentPassword,
      requestId: req.id,
    });
    return accepted(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function verifyChangeMobile(req, res, next) {
  try {
    const data = await usersService.verifyChangeMobileOtp({
      userId: req.user.userId,
      sessionId: req.user.sessionId,
      applicationId: req.user.applicationId,
      challengeId: req.body.challengeId,
      otp: req.body.otp,
      ipAddress: req.ip,
      requestId: req.id,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function resendChangeMobile(req, res, next) {
  try {
    const data = await usersService.resendChangeMobileOtp({
      challengeId: req.body.challengeId,
      requestId: req.id,
    });
    return accepted(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function requestChangeEmail(req, res, next) {
  try {
    const data = await usersService.requestChangeEmail({
      userId: req.user.userId,
      applicationId: req.user.applicationId,
      body: req.body,
      requestId: req.id,
    });
    return accepted(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function verifyChangeEmail(req, res, next) {
  try {
    const data = await usersService.verifyChangeEmail({
      userId: req.user.userId,
      sessionId: req.user.sessionId,
      applicationId: req.user.applicationId,
      challengeId: req.body.challengeId,
      otp: req.body.otp,
      currentEmailProof: req.body.currentEmailProof,
      ipAddress: req.ip,
      requestId: req.id,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function resendChangeEmail(req, res, next) {
  try {
    const data = await usersService.resendChangeEmail({
      userId: req.user.userId,
      challengeId: req.body.challengeId,
      requestId: req.id,
    });
    return accepted(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function requestVerifyCurrentEmail(req, res, next) {
  try {
    const data = await usersService.requestVerifyCurrentEmail({
      userId: req.user.userId,
      applicationId: req.user.applicationId,
      requestId: req.id,
    });
    return accepted(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function verifyCurrentEmail(req, res, next) {
  try {
    const data = await usersService.verifyCurrentEmail({
      userId: req.user.userId,
      applicationId: req.user.applicationId,
      challengeId: req.body.challengeId,
      otp: req.body.otp,
      ipAddress: req.ip,
      requestId: req.id,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function listSessions(req, res, next) {
  try {
    const result = await usersService.listOwnSessions({
      userId: req.user.userId,
      currentSessionId: req.user.sessionId,
      page: req.query.page,
      limit: req.query.limit,
    });
    return paginated(res, result.data, result.pagination);
  } catch (err) {
    return next(err);
  }
}

export async function revokeSession(req, res, next) {
  try {
    await usersService.revokeOwnSession({
      userId: req.user.userId,
      targetSessionId: req.params.sessionId,
    });
    return noContent(res);
  } catch (err) {
    return next(err);
  }
}

export async function revokeAllSessions(req, res, next) {
  try {
    await usersService.revokeAllOwnSessions({ userId: req.user.userId });
    return noContent(res);
  } catch (err) {
    return next(err);
  }
}

export async function getPreferences(req, res, next) {
  try {
    const data = await usersService.getPreferences(req.user.userId);
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function patchPreferences(req, res, next) {
  try {
    const data = await usersService.updatePreferences({
      userId: req.user.userId,
      applicationId: req.user.applicationId,
      patch: req.body,
      ipAddress: req.ip,
      requestId: req.id,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

