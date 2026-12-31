/** Typed client-side E2EE failures so UI can show localized messages. */

export type E2eeErrorCode =
  | "not_ready"
  | "recipient_not_ready"
  | "device_revoked"
  | "payload_too_large"
  | "invalid_code_format"
  | "invalid_recovery_code"
  | "no_backup"
  | "crypto_failed"
  | "storage_failed"
  | "network";

export class E2eeError extends Error {
  code: E2eeErrorCode;

  constructor(code: E2eeErrorCode, message?: string) {
    super(message ?? code);
    this.name = "E2eeError";
    this.code = code;
  }
}

export function isE2eeError(error: unknown): error is E2eeError {
  return error instanceof E2eeError;
}
