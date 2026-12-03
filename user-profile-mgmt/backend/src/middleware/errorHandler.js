import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import { logger } from '../config/logger.js';

/**
 * Custom application error with status code and machine-readable error code.
 */
export class AppError extends Error {
  /**
   * @param {string} message - Human-readable error message
   * @param {number} statusCode - HTTP status code
   * @param {string} errorCode - Machine-readable error code (e.g. 'VALIDATION_ERROR')
   * @param {object} [details] - Optional structured error details
   */
  constructor(message, statusCode = 500, errorCode = 'INTERNAL_ERROR', details = null) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.errorCode = errorCode;
    this.details = details;
  }
}

/**
 * Map Prisma-specific errors to AppError.
 */
function handlePrismaError(err) {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    switch (err.code) {
      case 'P2002': {
        const target = err.meta?.target;
        const fields = Array.isArray(target) ? target : [target];
        const labels = {
          email_lookup_hash: 'email address', emailLookupHash: 'email address',
          mobile_lookup_hash: 'mobile number', mobileLookupHash: 'mobile number',
          pan_lookup_hash: 'PAN number', panLookupHash: 'PAN number',
        };
        const identifier = fields.map((field) => labels[field]).find(Boolean);
        return new AppError(
          identifier ? `An account with this ${identifier} already exists.` : 'A record with these details already exists.',
          409,
          'UNIQUE_CONSTRAINT_VIOLATION',
        );
      }
      case 'P2025':
        return new AppError('Record not found.', 404, 'NOT_FOUND');
      default:
        return new AppError('A database error occurred.', 500, 'DATABASE_ERROR');
    }
  }
  if (err instanceof Prisma.PrismaClientValidationError) {
    return new AppError('Invalid data provided.', 400, 'VALIDATION_ERROR');
  }
  return null;
}

/**
 * Map Zod validation errors to AppError.
 */
function handleZodError(err) {
  if (err instanceof ZodError) {
    const issues = err.issues ?? err.errors ?? [];
    const details = issues.map((e) => ({
      path: e.path.join('.'),
      message: e.message,
      code: e.code,
    }));
    return new AppError('Validation failed.', 400, 'VALIDATION_ERROR', details);
  }
  return null;
}

/**
 * Central error-handling middleware.
 * Must have 4 parameters so Express recognizes it as an error handler.
 */
// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  const requestId = req.id || 'unknown';

  // Try mapping to known error types
  let appError =
    err instanceof AppError
      ? err
      : handlePrismaError(err) || handleZodError(err);

  if (!appError) {
    // Unknown / unexpected error
    appError = new AppError('Internal server error.', 500, 'INTERNAL_ERROR');
  }

  // Log the full error (with stack) server-side
  const logPayload = {
    requestId,
    statusCode: appError.statusCode,
    errorCode: appError.errorCode,
    message: appError.message,
  };

  if (appError.statusCode >= 500) {
    logger.error({ ...logPayload, err }, 'Unhandled server error');
  } else {
    logger.warn(logPayload, 'Client error');
  }

  // Build response — never expose stack traces or sensitive data in production
  const isProduction = process.env.NODE_ENV === 'production';

  const responseBody = {
    success: false,
    error: {
      code: appError.errorCode,
      message: isProduction && appError.statusCode >= 500
        ? 'Internal server error.'
        : appError.message,
      ...(appError.details && { details: appError.details }),
    },
    requestId,
  };

  res.status(appError.statusCode).json(responseBody);
}
