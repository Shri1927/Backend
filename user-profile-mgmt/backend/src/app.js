import express from 'express';
import { fileURLToPath } from 'node:url';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { openApiSpec } from './docs/openapi.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { requestId } from './middleware/requestId.js';
import { notFound } from './middleware/notFound.js';
import { errorHandler } from './middleware/errorHandler.js';
import { apiRouter } from './routes/index.js';

const app = express();
app.set('trust proxy', 1);

// 1. Security headers
app.use(helmet());

// 2. CORS — allow admin origin and handle credentials
app.use(
  cors({
    origin: [env.ADMIN_ORIGIN, ...env.CLIENT_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean)],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
  }),
);

// 3. Cookie parser
app.use(cookieParser());

// 4. Request ID
app.use(requestId);

// 5. HTTP request logging
app.use(
  pinoHttp({
    logger,
    genReqId: (req) => req.id,
    quietReqLogger: true,
    customSuccessMessage: (req, res) =>
      `${req.method} ${req.url} ${res.statusCode}`,
    customErrorMessage: (req, res, err) =>
      `${req.method} ${req.url} ${res.statusCode} — ${err.message}`,
  }),
);

// 6. JSON body parser with size limit
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));

// 7. OpenAPI docs (non-production) and API routes
if (env.NODE_ENV !== 'production') {
  app.use('/api/v1/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));
}
app.use('/api/v1/legal/pages', express.static(
  fileURLToPath(new URL('./legal/', import.meta.url)),
  { index: false, dotfiles: 'deny', maxAge: '1h' },
));
if (env.NODE_ENV === 'development') {
  app.use('/api/v1/legal/development', express.static(
    fileURLToPath(new URL('./development/legal/', import.meta.url)),
    { index: false, dotfiles: 'deny', maxAge: 0 },
  ));
}
app.use('/api/v1', apiRouter);

// 8. 404 handler for unmatched routes
app.use(notFound);

// 9. Central error handler
app.use(errorHandler);

export { app };
