import { isCardanoTestnetAddress, isEvmAddress, type ReceiveChain } from "@kiln/shared";

import type { MessageKey } from "./i18n";

const AMOUNT = /^(0|[1-9][0-9]*)(\.[0-9]{1,6})?$/;

/** The Intent page's amount check (dev plan L3): an i18n key for the problem, or null. */
export function amountError(amount: string, maxUsdc: number): MessageKey | null {
  const v = amount.trim();
  if (v === "") return "intent.err.empty";
  if (!AMOUNT.test(v) || Number(v) <= 0) return "intent.err.number";
  if (Number(v) > maxUsdc) return "intent.err.max";
  return null;
}

/**
 * The receive address check (dev plan L6). With the mock Solver, an address
 * ending in "fail" makes the deliver stage fail (to test that screen); it is
 * accepted only when the lock is simulated.
 */
export function receiveAddressError(chain: ReceiveChain, address: string, allowMockFail: boolean): MessageKey | null {
  const v = address.trim();
  if (allowMockFail && v.endsWith("fail") && (chain === "ethereum-sepolia" ? v.startsWith("0x") : v.startsWith("addr_test1"))) {
    return null;
  }
  if (chain === "cardano-preprod") return isCardanoTestnetAddress(v) ? null : "review.err.cardano";
  return isEvmAddress(v) ? null : "review.err.sepolia";
}
