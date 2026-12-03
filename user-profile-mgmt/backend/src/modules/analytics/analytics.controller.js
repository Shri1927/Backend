import { accepted } from '../../utils/apiResponse.js';
import * as analyticsService from './analytics.service.js';

export async function ingestSingle(req, res, next) {
  try {
    const data = await analyticsService.ingestEvent({
      userId: req.user.userId,
      applicationId: req.user.applicationId,
      sessionId: req.user.sessionId,
      deviceId: req.user.deviceId,
      event: req.body,
    });
    return accepted(res, data);
  } catch (err) {
    return next(err);
  }
}

export async function ingestBatch(req, res, next) {
  try {
    const data = await analyticsService.ingestEventBatch({
      userId: req.user.userId,
      applicationId: req.user.applicationId,
      sessionId: req.user.sessionId,
      deviceId: req.user.deviceId,
      events: req.body.events,
    });
    return accepted(res, data);
  } catch (err) {
    return next(err);
  }
}

