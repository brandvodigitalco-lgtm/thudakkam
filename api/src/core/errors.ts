/**
 * Errors with stable machine-readable codes, rendered in the standard envelope:
 * {success: false, message, error: {code, details}}. Same codes and statuses as the Django API.
 * `message` is the English text; it is translated per request when the response is written.
 */
export type FieldErrors = Record<string, string[]>;

export class AppError extends Error {
  constructor(
    message: string,
    public readonly code: string = "bad_request",
    public readonly status: number = 400,
    public readonly details: Record<string, unknown> = {},
    public readonly params?: Record<string, string | number>,
    public readonly retryAfter?: number,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const forbidden = (message = "You do not have permission to perform this action.", code = "permission_denied") =>
  new AppError(message, code, 403);

export const conflict = (message = "This conflicts with existing data.", code = "conflict") => new AppError(message, code, 409);

export const notFound = (message = "Not found.") => new AppError(message, "not_found", 404);

export const rateLimited = (message = "Too many requests. Please try again later.", code = "rate_limited", retryAfter?: number) =>
  new AppError(message, code, 429, {}, undefined, retryAfter);

export const notAuthenticated = () =>
  new AppError("Authentication credentials were not provided.", "not_authenticated", 401);

/** Field-level validation errors. Messages are English; they are translated when written. */
export class ValidationError extends AppError {
  constructor(public readonly fields: FieldErrors) {
    super("Please correct the highlighted fields.", "validation_error", 400, fields);
    this.name = "ValidationError";
  }
}
