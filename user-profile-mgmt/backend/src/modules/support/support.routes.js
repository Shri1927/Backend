import { Router } from 'express';
import { authenticateClient } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { paginationQuerySchema } from '../users/users.validation.js';
import { createSupportSchema } from './support.validation.js';
import * as supportController from './support.controller.js';

const supportClientRouter = Router();
supportClientRouter.use(authenticateClient);

supportClientRouter.post('/', validate(createSupportSchema), supportController.createSupport);
supportClientRouter.get('/', validate(paginationQuerySchema, 'query'), supportController.listSupport);

export { supportClientRouter };

