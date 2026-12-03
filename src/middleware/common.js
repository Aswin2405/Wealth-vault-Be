import mongoose from 'mongoose';
import { z } from 'zod';
import { isDbReady } from '../config/db.js';
import { env } from '../config/env.js';
import { AppError, badRequest } from '../utils/errors.js';

/** While MongoDB is still connecting (cold start), answer 503 so the app shows "waking up" and retries. */
export function requireDb(_req, res, next) {
  if (isDbReady()) return next();
  res.set('Retry-After', '3');
  next(new AppError(503, 'DB_NOT_READY', 'The vault database is waking up. Please wait a moment…'));
}

/** Validate req.body (or another part) with a Zod schema; replaces it with the parsed value. */
export const validate =
  (schema, part = 'body') =>
  (req, _res, next) => {
    const result = schema.safeParse(req[part] ?? {});
    if (!result.success) {
      const issues = result.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
      const first = issues[0];
      throw badRequest(first ? `${first.field ? `${first.field}: ` : ''}${first.message}` : 'Invalid request.', issues);
    }
    if (part === 'body') req.body = result.data;
    else req.validated = result.data;
    next();
  };

export const objectId = z.string().refine((v) => mongoose.isValidObjectId(v), 'Invalid id');

export function notFoundHandler(req, _res, next) {
  next(new AppError(404, 'ROUTE_NOT_FOUND', `No route for ${req.method} ${req.path}`));
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  let status = 500;
  let code = 'SERVER_ERROR';
  let message = 'Something went wrong on our side. Please try again.';
  let details;

  if (err instanceof AppError) {
    ({ status, code, message, details } = err);
  } else if (err?.type === 'entity.parse.failed') {
    status = 400;
    code = 'BAD_JSON';
    message = 'Malformed request body.';
  } else if (err?.type === 'entity.too.large' || err?.code === 'LIMIT_FILE_SIZE') {
    status = 413;
    code = 'TOO_LARGE';
    message = `File is too large. Max ${Math.round(env.maxUploadBytes / 1024 / 1024)} MB.`;
  } else if (err instanceof mongoose.Error.ValidationError) {
    status = 400;
    code = 'VALIDATION_ERROR';
    message = Object.values(err.errors)[0]?.message || 'Invalid data.';
  } else if (err instanceof mongoose.Error.CastError) {
    status = 400;
    code = 'BAD_ID';
    message = 'Invalid id.';
  } else if (err?.code === 11000) {
    status = 409;
    code = 'DUPLICATE';
    message = 'That already exists.';
  } else if (
    err?.name === 'MongoNotConnectedError' ||
    err?.name === 'MongoServerSelectionError' ||
    err?.name === 'MongoNetworkError' ||
    /buffering timed out|Client must be connected/i.test(err?.message || '')
  ) {
    status = 503;
    code = 'DB_NOT_READY';
    message = 'The vault database is waking up. Please wait a moment…';
    res.set('Retry-After', '3');
  }

  if (status >= 500 && code !== 'DB_NOT_READY') {
    console.error(`💥 ${req.method} ${req.originalUrl}`, err);
  }

  res.status(status).json({ error: { code, message, ...(details ? { details } : {}) } });
}
