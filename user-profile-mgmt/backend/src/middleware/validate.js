import { AppError } from './errorHandler.js';

/**
 * Validate request body, query, or params against a Zod schema.
 * Rejects unknown fields when schema uses .strict().
 *
 * @param {import('zod').ZodSchema} schema
 * @param {'body'|'query'|'params'} [source='body']
 */
export function validate(schema, source = 'body') {
  return (req, _res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      const issues = result.error.issues ?? result.error.errors ?? [];
      const details = issues.map((e) => ({
        path: e.path.join('.'),
        message: e.message,
        code: e.code,
      }));
      return next(new AppError('Validation failed.', 422, 'VALIDATION_ERROR', details));
    }
    if (source === 'query') {
      Object.defineProperty(req, 'query', {
        value: result.data,
        writable: true,
        enumerable: true,
        configurable: true,
      });
    } else {
      req[source] = result.data;
    }
    return next();
  };
}

