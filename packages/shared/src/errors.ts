/**
 * API error codes (Tech Doc §15 "Errors"). Shape on the wire: {code, message_key, details}.
 * message_key is translated on the client; details never carry business values.
 */
export const ERROR_HTTP_STATUS = {
  // listed in Tech Doc §15
  unauthorized: 401,
  device_revoked: 401,
  forbidden: 403,
  validation: 400,
  locked: 409,
  deleted: 410,
  duplicate_key: 409,
  credit_limit_block: 422,
  oversell_block: 422,
  plan_limit: 403,
  day_closed: 409,
  needs_2fa: 403,
  read_only_account: 403,
  // used elsewhere in the Tech Doc (§12, §18, §22, §23, §15 rate limits)
  dependency_rejected: 409,
  stale_preview: 409,
  upgrade_required: 426,
  low_confidence: 422,
  not_found: 404,
  rate_limited: 429,
  internal: 500,
} as const;

export type ErrorCode = keyof typeof ERROR_HTTP_STATUS;

export type ErrorDetails = Record<string, unknown>;

export interface ErrorBody {
  code: ErrorCode;
  message_key: string;
  details: ErrorDetails;
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly details: ErrorDetails;

  constructor(code: ErrorCode, details: ErrorDetails = {}) {
    super(code); // the message is the code itself, never a value-bearing sentence
    this.name = "AppError";
    this.code = code;
    this.details = details;
  }

  get httpStatus(): number {
    return ERROR_HTTP_STATUS[this.code];
  }

  toBody(): ErrorBody {
    return { code: this.code, message_key: `errors.${this.code}`, details: this.details };
  }
}
