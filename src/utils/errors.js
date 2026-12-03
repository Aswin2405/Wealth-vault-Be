/**
 * Operational error with an HTTP status and a stable machine-readable code
 * the app uses to decide what to show.
 */
export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message, details) => new AppError(400, 'BAD_REQUEST', message, details);
export const unauthorized = (message = 'Please log in again.', code = 'UNAUTHORIZED') => new AppError(401, code, message);
export const forbidden = (message = "You don't have permission to do that.", code = 'FORBIDDEN') => new AppError(403, code, message);
export const notFound = (message = 'Not found.') => new AppError(404, 'NOT_FOUND', message);
export const conflict = (message, code = 'CONFLICT') => new AppError(409, code, message);
