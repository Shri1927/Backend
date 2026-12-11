import { success, created, paginated } from '../../utils/apiResponse.js';
import * as ingestionService from './ingestion.service.js';

export async function getDashboard(req, res, next) {
  try {
    const data = await ingestionService.getIngestionDashboard(req.admin.applicationId);
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function listAccounts(req, res, next) {
  try {
    const data = await ingestionService.listGmailAccounts(req.admin.applicationId);
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function createAccount(req, res, next) {
  try {
    const data = await ingestionService.createGmailAccount({
      applicationId: req.admin.applicationId,
      actorUserId: req.admin.userId,
      ...req.body,
      requestId: req.id,
      ipAddress: req.ip,
    });
    return created(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function updateAccount(req, res, next) {
  try {
    const data = await ingestionService.updateGmailAccount({
      applicationId: req.admin.applicationId,
      accountId: req.params.accountId,
      actorUserId: req.admin.userId,
      ...req.body,
      requestId: req.id,
      ipAddress: req.ip,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function testAccountConnection(req, res, next) {
  try {
    const data = await ingestionService.testGmailAccountConnection({
      applicationId: req.admin.applicationId,
      accountId: req.params.accountId,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function listSources(req, res, next) {
  try {
    const data = await ingestionService.listReportSources(req.admin.applicationId);
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function createSource(req, res, next) {
  try {
    const data = await ingestionService.createReportSource({
      applicationId: req.admin.applicationId,
      actorUserId: req.admin.userId,
      ...req.body,
      requestId: req.id,
      ipAddress: req.ip,
    });
    return created(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function updateSource(req, res, next) {
  try {
    const data = await ingestionService.updateReportSource({
      applicationId: req.admin.applicationId,
      sourceId: req.params.sourceId,
      actorUserId: req.admin.userId,
      updates: req.body,
      requestId: req.id,
      ipAddress: req.ip,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function syncSourceNow(req, res, next) {
  try {
    const data = await ingestionService.syncReportSource({
      applicationId: req.admin.applicationId,
      sourceId: req.params.sourceId,
      triggerType: 'MANUAL',
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function listMappings(req, res, next) {
  try {
    const data = await ingestionService.listMappingProfiles(req.admin.applicationId);
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function createMapping(req, res, next) {
  try {
    const data = await ingestionService.createMappingProfile({
      applicationId: req.admin.applicationId,
      actorUserId: req.admin.userId,
      ...req.body,
      requestId: req.id,
      ipAddress: req.ip,
    });
    return created(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function listJobs(req, res, next) {
  try {
    const result = await ingestionService.listImportJobs({
      applicationId: req.admin.applicationId,
      page: req.query.page,
      limit: req.query.limit,
      status: req.query.status,
    });
    return paginated(res, result.data, result.pagination);
  } catch (err) {
    return next(err);
  }
}

export async function listErrors(req, res, next) {
  try {
    const data = await ingestionService.listSanitizedErrors({
      applicationId: req.admin.applicationId,
      page: req.query.page,
      limit: req.query.limit,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}
