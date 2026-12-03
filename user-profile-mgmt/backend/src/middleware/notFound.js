import { AppError } from './errorHandler.js';

/**
 * 404 handler for unmatched routes.
 */
export function notFound(req, _res, next) {
  next(new AppError(`Route not found: ${req.method} ${req.originalUrl}`, 404, 'NOT_FOUND'));
}
