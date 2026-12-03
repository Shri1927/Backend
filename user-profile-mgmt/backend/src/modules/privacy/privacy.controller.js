import { success, created, paginated } from '../../utils/apiResponse.js';
import * as privacyService from './privacy.service.js';

export async function createPrivacyRequest(req, res, next) {
  try {
    const data = await privacyService.createPrivacyRequest({
      userId: req.user.userId,
      applicationId: req.user.applicationId,
      requestType: req.body.requestType,
      details: req.body.details,
      currentPassword: req.body.currentPassword,
      ipAddress: req.ip,
      requestId: req.id,
    });
    return created(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function listPrivacyRequests(req, res, next) {
  try {
    const result = await privacyService.listOwnPrivacyRequests({
      userId: req.user.userId,
      applicationId: req.user.applicationId,
      page: req.query.page,
      limit: req.query.limit,
    });
    return paginated(res, result.data, result.pagination);
  } catch (err) {
    return next(err);
  }
}

export async function listConsents(req, res, next) {
  try {
    const result = await privacyService.listOwnConsents({
      userId: req.user.userId,
      applicationId: req.user.applicationId,
      page: req.query.page,
      limit: req.query.limit,
    });
    return paginated(res, result.data, result.pagination);
  } catch (err) {
    return next(err);
  }
}

export async function recordConsent(req, res, next) {
  try {
    const data = await privacyService.recordConsent({
      userId: req.user.userId,
      applicationId: req.user.applicationId,
      documentId: req.body.documentId,
      purposeCode: req.body.purposeCode,
      decision: req.body.decision,
      ipAddress: req.ip,
      requestId: req.id,
    });
    return created(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function listLegalDocuments(_req, res, next) {
  try {
    const data = await privacyService.listLegalDocuments();
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

