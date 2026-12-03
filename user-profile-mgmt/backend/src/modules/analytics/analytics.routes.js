import { Router } from 'express';
import { authenticateClient } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { singleEventSchema, batchEventsSchema } from './analytics.validation.js';
import * as analyticsController from './analytics.controller.js';

const analyticsRouter = Router();
analyticsRouter.use(authenticateClient);

analyticsRouter.post('/events', validate(singleEventSchema), analyticsController.ingestSingle);
analyticsRouter.post('/events/batch', validate(batchEventsSchema), analyticsController.ingestBatch);

export { analyticsRouter };

