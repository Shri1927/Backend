import { success, paginated } from '../../utils/apiResponse.js';
import * as investmentsService from './investments.service.js';

export async function getMySummary(req, res, next) {
  try {
    const data = await investmentsService.getClientInvestmentsSummary({
      userId: req.user.userId,
      applicationId: req.user.applicationId,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function getMyFolios(req, res, next) {
  try {
    const data = await investmentsService.listClientFolios({
      userId: req.user.userId,
      applicationId: req.user.applicationId,
    });
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function getMyTransactions(req, res, next) {
  try {
    const result = await investmentsService.listClientTransactions({
      userId: req.user.userId,
      applicationId: req.user.applicationId,
      ...req.query,
    });
    return paginated(res, result.data, result.pagination);
  } catch (err) {
    return next(err);
  }
}

export async function getVbSummary(req, res, next) {
  try {
    const data = await investmentsService.getVbImportSummary(req.admin.applicationId);
    return success(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function getVbJobs(req, res, next) {
  try {
    const result = await investmentsService.getVbImportJobs({
      applicationId: req.admin.applicationId,
      page: req.query.page,
      limit: req.query.limit,
    });
    return paginated(res, result.data, result.pagination);
  } catch (err) {
    return next(err);
  }
}
