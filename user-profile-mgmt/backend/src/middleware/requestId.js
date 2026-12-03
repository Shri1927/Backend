import { randomUUID } from 'node:crypto';

/**
 * Generates a unique request ID and attaches it to the request object
 * and the response X-Request-Id header.
 */
export function requestId(req, res, next) {
  const id = req.headers['x-request-id'] || randomUUID();
  req.id = id;
  res.setHeader('X-Request-Id', id);
  next();
}
