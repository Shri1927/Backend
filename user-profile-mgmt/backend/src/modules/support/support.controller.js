import { created, paginated } from '../../utils/apiResponse.js';
import * as supportService from './support.service.js';

export async function createSupport(req, res, next) {
  try {
    const data = await supportService.createClientSupport({
      userId: req.user.userId,
      applicationId: req.user.applicationId,
      category: req.body.category,
      description: req.body.description,
    });
    return created(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function listSupport(req, res, next) {
  try {
    const result = await supportService.listClientSupport({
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

