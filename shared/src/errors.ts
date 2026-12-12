// Error codes shared by the Solver API and the frontend. The frontend maps each
// code to user-facing copy; it never shows a raw error message as the headline.

export const ERROR_CODES = [
  /** Frontend: no CIP-30 wallet detected. */
  "WALLET_NOT_INSTALLED",
  /** Frontend or Solver: a request or a chain submission failed. */
  "NETWORK_ERROR",
  /** Preflight rejected the requested route or amount before locking. */
  "DELIVERY_UNAVAILABLE",
  /** Frontend: the user rejected the signature in the wallet. */
  "SIGN_REJECTED",
  /** Delivery is still unconfirmed at DELIVERY_DELAYED_AFTER_MS. */
  "DELIVERY_DELAYED",
  /** Solver: the datum's terms_commitment does not match the posted terms. */
  "COMMITMENT_MISMATCH",
  /** Solver: the lock confirmed after terms.expiresAt. */
  "QUOTE_EXPIRED",
  /** Solver: the borrow is above 25% of the collateral value. */
  "LTV_TOO_HIGH",
  /** The protocol is paused on chain. */
  "PROTOCOL_PAUSED",
  /** Solver: the request body or query is malformed (HTTP 400). */
  "INVALID_REQUEST",
  "INTERNAL",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** The body of every non-2xx Solver response. */
export interface ApiError {
  error: { code: ErrorCode; message: string };
}

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === "string" && (ERROR_CODES as readonly string[]).includes(value);
}

export function isApiError(value: unknown): value is ApiError {
  if (typeof value !== "object" || value === null) return false;
  const error = (value as { error?: unknown }).error;
  if (typeof error !== "object" || error === null) return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  return isErrorCode(code) && typeof message === "string";
}

/** An Error that carries an ErrorCode, for throwing across module boundaries. */
export class KilnError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = "KilnError";
    this.code = code;
  }

  toApiError(): ApiError {
    return { error: { code: this.code, message: this.message } };
  }
}
