import { isErrorCode, KilnError } from "@kiln/shared";

/** Any thrown value as a KilnError: its own code if it has one, else INTERNAL. */
export function toKilnError(err: unknown): KilnError {
  if (err instanceof KilnError) return err;
  const code = (err as { code?: unknown } | null)?.code;
  const message = err instanceof Error ? err.message : String(err);
  return new KilnError(isErrorCode(code) ? code : "INTERNAL", message);
}

/** CIP-30: APIError Refused (-3), TxSignError UserDeclined (2), DataSignError UserDeclined (3). */
export function isWalletRefusal(err: unknown): boolean {
  const e = err as { code?: unknown; info?: unknown; message?: unknown; details?: { walletCode?: unknown } } | null;
  const code = e?.details?.walletCode ?? e?.code;
  if (code === -3 || code === 2 || code === 3) return true;
  const text = `${String(e?.info ?? "")} ${String(e?.message ?? "")}`.toLowerCase();
  return /declin|reject|refus|cancel|denied/.test(text);
}
