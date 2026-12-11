import { Router } from 'express';
import { healthRouter } from '../modules/health/health.routes.js';
import { authRouter } from '../modules/auth/auth.routes.js';
import { usersRouter } from '../modules/users/users.routes.js';
import { privacyClientRouter, legalRouter } from '../modules/privacy/privacy.routes.js';
import { supportClientRouter } from '../modules/support/support.routes.js';
import { adminAuthRouter } from '../modules/adminAuth/adminAuth.routes.js';
import { superAdminRouter } from '../modules/superAdmin/superAdmin.routes.js';
import { superAdminIngestRouter } from '../modules/ingestion/ingestion.routes.js';
import { vbAdminRouter } from '../modules/vbAdmin/vbAdmin.routes.js';
import { clientInvestmentsRouter, vbInvestmentsRouter } from '../modules/investments/investments.routes.js';
import { analyticsRouter } from '../modules/analytics/analytics.routes.js';

const apiRouter = Router();

// Health checks (public)
apiRouter.use('/health', healthRouter);

// Mobile client authentication (#1–11)
apiRouter.use('/auth', authRouter);

// Mobile client profile, contact changes, sessions, preferences (#12–23, #29–30, #93–94)
apiRouter.use('/users', usersRouter);

// Mobile client investments (verified ownership only)
apiRouter.use('/users/me/investments', clientInvestmentsRouter);

// Mobile client privacy & consents (#24–26, #98)
apiRouter.use('/users/me', privacyClientRouter);

// Mobile client support (#27–28)
apiRouter.use('/users/me/support', supportClientRouter);

// Public legal documents (#86)
apiRouter.use('/legal', legalRouter);

// Admin authentication & MFA (#75–81, #87, #89–92)
apiRouter.use('/admin-auth', adminAuthRouter);

// Technical Super Admin portal (#52–74, #88) + Data Ingestion
apiRouter.use('/super-admin/ingest', superAdminIngestRouter);
apiRouter.use('/super-admin', superAdminRouter);

// VB Admin portal (#31–51, #95–97) + Sanitized Investment Imports
apiRouter.use('/admin/investments', vbInvestmentsRouter);
apiRouter.use('/admin', vbAdminRouter);

// Client analytics ingestion (#82–83)
apiRouter.use('/analytics', analyticsRouter);

export { apiRouter };
