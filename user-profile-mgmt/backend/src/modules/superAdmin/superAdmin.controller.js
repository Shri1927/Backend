import { success, created, accepted, paginated } from '../../utils/apiResponse.js';
import * as superAdminService from './superAdmin.service.js';
import { getSifOperations } from './sifOperations.service.js';

export async function sifOperations(_req, res, next) {
  try {
    res.set('Cache-Control', 'no-store');
    return success(res, await getSifOperations());
  } catch (err) { return next(err); }
}

export async function dashboardSummary(req, res, next) {
  try {
    const data = await superAdminService.getDashboardSummary(req.admin.applicationId);
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function dashboardAuth(req, res, next) {
  try {
    const data = await superAdminService.getAuthMetrics({
      applicationId: req.admin.applicationId,
      from: req.query.from,
      to: req.query.to,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function dashboardSecurity(req, res, next) {
  try {
    const data = await superAdminService.getSecurityMetrics({
      applicationId: req.admin.applicationId,
      from: req.query.from,
      to: req.query.to,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function listAdmins(req, res, next) {
  try {
    const result = await superAdminService.listVbAdmins({
      applicationId: req.admin.applicationId,
      page: req.query.page,
      limit: req.query.limit,
    });
    return paginated(res, result.data, result.pagination);
  } catch (err) {
    return next(err);
  }
}

export async function createAdmin(req, res, next) {
  try {
    const data = await superAdminService.createVbAdmin({
      applicationId: req.admin.applicationId,
      actorUserId: req.admin.userId,
      ...req.body,
      ipAddress: req.ip,
      requestId: req.id,
    });
    return created(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function getAdmin(req, res, next) {
  try {
    const data = await superAdminService.getVbAdmin({
      adminId: req.params.adminId,
      applicationId: req.admin.applicationId,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function patchAdmin(req, res, next) {
  try {
    const data = await superAdminService.updateVbAdmin({
      adminId: req.params.adminId,
      applicationId: req.admin.applicationId,
      actorUserId: req.admin.userId,
      fullName: req.body.fullName,
      reason: req.body.reason,
      ipAddress: req.ip,
      requestId: req.id,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function resetMfa(req, res, next) {
  try {
    const data = await superAdminService.resetVbAdminMfa({
      adminId: req.params.adminId,
      applicationId: req.admin.applicationId,
      actorUserId: req.admin.userId,
      actorSessionId: req.admin.sessionId,
      reason: req.body.reason,
      recentMfaProof: req.body.recentMfaProof,
      ipAddress: req.ip,
      requestId: req.id,
    });
    return accepted(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function resendInvitation(req, res, next) {
  try {
    const data = await superAdminService.resendVbAdminInvitation({
      adminId: req.params.adminId,
      applicationId: req.admin.applicationId,
      actorUserId: req.admin.userId,
      reason: req.body.reason,
      ipAddress: req.ip,
      requestId: req.id,
    });
    return accepted(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function listRoles(_req, res, next) {
  try {
    return success(res, await superAdminService.listRoles());
  } catch (err) {
    return next(err);
  }
}

export async function listPermissions(_req, res, next) {
  try {
    return success(res, await superAdminService.listPermissions());
  } catch (err) {
    return next(err);
  }
}

export async function getAdminPermissions(req, res, next) {
  try {
    const data = await superAdminService.getAdminPermissions({
      adminId: req.params.adminId,
      applicationId: req.admin.applicationId,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function replaceAdminPermissions(req, res, next) {
  try {
    const data = await superAdminService.replaceAdminPermissions({
      adminId: req.params.adminId,
      applicationId: req.admin.applicationId,
      actorUserId: req.admin.userId,
      permissions: req.body.permissions,
      reason: req.body.reason,
      ipAddress: req.ip,
      requestId: req.id,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function systemHealth(_req, res, next) {
  try {
    return success(res, await superAdminService.getSystemHealth());
  } catch (err) {
    return next(err);
  }
}

export async function systemDatabase(_req, res, next) {
  try {
    return success(res, await superAdminService.getDatabaseMetrics());
  } catch (err) {
    return next(err);
  }
}

export async function systemRedis(_req, res, next) {
  try {
    return success(res, await superAdminService.getRedisMetrics());
  } catch (err) {
    return next(err);
  }
}

export async function systemEmail(req, res, next) {
  try {
    const data = await superAdminService.getEmailMetrics({
      applicationId: req.admin.applicationId,
      from: req.query.from,
      to: req.query.to,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function systemSms(req, res, next) {
  try {
    const data = await superAdminService.getSmsMetrics({
      applicationId: req.admin.applicationId,
      from: req.query.from,
      to: req.query.to,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function auditLogs(req, res, next) {
  try {
    const result = await superAdminService.listAuditLogs({
      applicationId: req.admin.applicationId,
      ...req.query,
    });
    return paginated(res, result.data, result.pagination);
  } catch (err) {
    return next(err);
  }
}

export async function loginAttempts(req, res, next) {
  try {
    const result = await superAdminService.listLoginAttempts({
      applicationId: req.admin.applicationId,
      ...req.query,
    });
    return paginated(res, result.data, result.pagination);
  } catch (err) {
    return next(err);
  }
}

export async function securityEvents(req, res, next) {
  try {
    const result = await superAdminService.listSecurityEvents({
      applicationId: req.admin.applicationId,
      ...req.query,
    });
    return paginated(res, result.data, result.pagination);
  } catch (err) {
    return next(err);
  }
}

export async function listUsers(req, res, next) {
  try {
    const result = await superAdminService.listTechnicalUsers({
      applicationId: req.admin.applicationId,
      ...req.query,
    });
    return paginated(res, result.data, result.pagination);
  } catch (err) {
    return next(err);
  }
}

export async function userDiagnostics(req, res, next) {
  try {
    const data = await superAdminService.getUserDiagnostics({
      userId: req.params.userId,
      applicationId: req.admin.applicationId,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function revokeUserSessions(req, res, next) {
  try {
    const data = await superAdminService.revokeUserSessions({
      userId: req.params.userId,
      applicationId: req.admin.applicationId,
      actorUserId: req.admin.userId,
      actorSessionId: req.admin.sessionId,
      reason: req.body.reason,
      recentMfaProof: req.body.recentMfaProof,
      ipAddress: req.ip,
      requestId: req.id,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function supportList(req, res, next) {
  try {
    const result = await superAdminService.listTechnicalSupport({
      applicationId: req.admin.applicationId,
      ...req.query,
    });
    return paginated(res, result.data, result.pagination);
  } catch (err) {
    return next(err);
  }
}

