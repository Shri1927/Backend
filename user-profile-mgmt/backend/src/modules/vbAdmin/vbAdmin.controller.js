import { success, created, accepted, paginated } from '../../utils/apiResponse.js';
import * as vbService from './vbAdmin.service.js';
import { formatAdminUserDetail } from '../rbac/fieldFilter.js';

export async function dashboardSummary(req, res, next) {
  try {
    return success(
      res,
      await vbService.getDashboardSummary({
        applicationId: req.admin.applicationId,
        ...req.query,
      }),
    );
  } catch (err) {
    return next(err);
  }
}

export async function registrationTrends(req, res, next) {
  try {
    return success(
      res,
      await vbService.getRegistrationTrends({
        applicationId: req.admin.applicationId,
        ...req.query,
      }),
    );
  } catch (err) {
    return next(err);
  }
}

export async function recentUsers(req, res, next) {
  try {
    return success(
      res,
      await vbService.getRecentUsers({
        applicationId: req.admin.applicationId,
        limit: req.query.limit,
      }),
    );
  } catch (err) {
    return next(err);
  }
}

export async function listUsers(req, res, next) {
  try {
    const result = await vbService.listUsers({
      applicationId: req.admin.applicationId,
      ...req.query,
    });
    return paginated(res, result.data, result.pagination);
  } catch (err) {
    return next(err);
  }
}

export async function getUser(req, res, next) {
  try {
    return success(
      res,
      await vbService.getUserDetail({
        userId: req.params.userId,
        applicationId: req.admin.applicationId,
        effectivePermissions: req.admin.permissions,
      }),
    );
  } catch (err) {
    return next(err);
  }
}

export async function patchUser(req, res, next) {
  try {
    const user = await vbService.updateUserProfile({
      userId: req.params.userId,
      applicationId: req.admin.applicationId,
      actorUserId: req.admin.userId,
      fullName: req.body.fullName,
      reason: req.body.reason,
      ipAddress: req.ip,
      requestId: req.id,
    });
    return success(res, formatAdminUserDetail(user, req.admin.permissions));
  } catch (err) {
    return next(err);
  }
}

export async function searchUsers(req, res, next) {
  try {
    const result = await vbService.sensitiveUserSearch({
      applicationId: req.admin.applicationId,
      actorUserId: req.admin.userId,
      effectivePermissions: req.admin.permissions,
      field: req.body.field,
      value: req.body.value,
      page: req.body.pagination?.page,
      limit: req.body.pagination?.limit,
      ipAddress: req.ip,
      requestId: req.id,
    });
    return paginated(res, result.data, result.pagination);
  } catch (err) {
    return next(err);
  }
}

export async function userProfileHistory(req, res, next) {
  try {
    const result = await vbService.getUserProfileHistory({
      userId: req.params.userId,
      applicationId: req.admin.applicationId,
      ...req.query,
    });
    return paginated(res, result.data, result.pagination);
  } catch (err) {
    return next(err);
  }
}

export async function userDevices(req, res, next) {
  try {
    const result = await vbService.getUserDevices({
      userId: req.params.userId,
      applicationId: req.admin.applicationId,
      ...req.query,
    });
    return paginated(res, result.data, result.pagination);
  } catch (err) {
    return next(err);
  }
}

export async function userLoginHistory(req, res, next) {
  try {
    const result = await vbService.getUserLoginHistory({
      userId: req.params.userId,
      applicationId: req.admin.applicationId,
      ...req.query,
    });
    return paginated(res, result.data, result.pagination);
  } catch (err) {
    return next(err);
  }
}

export async function userUsageSummary(req, res, next) {
  try {
    return success(
      res,
      await vbService.getUserUsageSummary({
        userId: req.params.userId,
        applicationId: req.admin.applicationId,
        ...req.query,
      }),
    );
  } catch (err) {
    return next(err);
  }
}

export async function analyticsOverview(req, res, next) {
  try {
    return success(
      res,
      await vbService.getAnalyticsOverview({
        applicationId: req.admin.applicationId,
        ...req.query,
      }),
    );
  } catch (err) {
    return next(err);
  }
}

export async function analyticsUserGrowth(req, res, next) {
  try {
    return success(
      res,
      await vbService.getRegistrationTrends({
        applicationId: req.admin.applicationId,
        ...req.query,
      }),
    );
  } catch (err) {
    return next(err);
  }
}

export async function analyticsPlatformDistribution(req, res, next) {
  try {
    return success(
      res,
      await vbService.getPlatformDistribution({
        applicationId: req.admin.applicationId,
        ...req.query,
      }),
    );
  } catch (err) {
    return next(err);
  }
}

export async function analyticsFeatureUsage(req, res, next) {
  try {
    return success(
      res,
      await vbService.getFeatureUsage({
        applicationId: req.admin.applicationId,
        ...req.query,
      }),
    );
  } catch (err) {
    return next(err);
  }
}

export async function generateReport(req, res, next) {
  try {
    const data = await vbService.generateReport({
      applicationId: req.admin.applicationId,
      actorUserId: req.admin.userId,
      ...req.body,
      ipAddress: req.ip,
      requestId: req.id,
    });
    return accepted(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function getReport(req, res, next) {
  try {
    return success(
      res,
      await vbService.getReportJob({
        reportId: req.params.reportId,
        applicationId: req.admin.applicationId,
        actorUserId: req.admin.userId,
      }),
    );
  } catch (err) {
    return next(err);
  }
}

export async function downloadReport(req, res, next) {
  try {
    const file = await vbService.downloadReport({
      reportId: req.params.reportId,
      applicationId: req.admin.applicationId,
      actorUserId: req.admin.userId,
      effectivePermissions: req.admin.permissions,
      ipAddress: req.ip,
      requestId: req.id,
    });
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    return res.status(200).send(file.buffer);
  } catch (err) {
    return next(err);
  }
}

export async function listSupport(req, res, next) {
  try {
    const result = await vbService.listSupportRecords({
      applicationId: req.admin.applicationId,
      ...req.query,
    });
    return paginated(res, result.data, result.pagination);
  } catch (err) {
    return next(err);
  }
}

export async function createUserSupport(req, res, next) {
  try {
    const data = await vbService.createUserSupport({
      userId: req.params.userId,
      applicationId: req.admin.applicationId,
      actorUserId: req.admin.userId,
      ...req.body,
    });
    return created(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function patchSupport(req, res, next) {
  try {
    const data = await vbService.updateSupportRecord({
      supportId: req.params.supportId,
      applicationId: req.admin.applicationId,
      actorUserId: req.admin.userId,
      ...req.body,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function recoveryAssistance(req, res, next) {
  try {
    const data = await vbService.sendRecoveryAssistance({
      userId: req.params.userId,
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

export async function listPrivacyRequests(req, res, next) {
  try {
    const result = await vbService.listAdminPrivacyRequests({
      applicationId: req.admin.applicationId,
      ...req.query,
    });
    return paginated(res, result.data, result.pagination);
  } catch (err) {
    return next(err);
  }
}

export async function resolvePrivacyRequest(req, res, next) {
  try {
    const data = await vbService.resolvePrivacyRequest({
      requestId: req.params.requestId,
      applicationId: req.admin.applicationId,
      actorUserId: req.admin.userId,
      actorSessionId: req.admin.sessionId,
      ...req.body,
      ipAddress: req.ip,
      requestIdParam: req.id,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

