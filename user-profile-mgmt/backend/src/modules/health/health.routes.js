import { Router } from 'express';
import { liveness, readiness } from './health.controller.js';

const router = Router();

router.get('/live', liveness);
router.get('/ready', readiness);

export { router as healthRouter };
