import { KilnError, type Terms } from "@kiln/shared";

import { USE_TX_STUB } from "./env";
import type { Cip30Api } from "./wallet";

// The lock transaction (dev plan L6, D6). With NEXT_PUBLIC_USE_TX_STUB=1 it is
// simulated: 2 s, then a random hash. Otherwise kiln-off-chain builds it, the
// wallet signs and submits; that code loads only when needed (MeshJS is big).

export type Protection = { amount: bigint; balance: bigint | null; stressPrice: number };

export type LockInput = {
  protection?: Protection;
  terms: Terms;
  /** The fee in lovelace (raised to the deployment's minimum). */
  feeLovelace: bigint;
  /** The connected CIP-30 wallet; null for the demo wallet. */
  wallet: Cip30Api | null;
};

const randomTxHash = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");

export async function lockCollateral(input: LockInput): Promise<{ txHash: string }> {
  if (USE_TX_STUB) {
    await new Promise((r) => setTimeout(r, 2000));
    return { txHash: randomTxHash() };
  }
  if (input.wallet === null) {
    throw new KilnError("WALLET_NOT_INSTALLED", "Connect a Cardano wallet to sign the lock");
  }
  const { lockWithWallet } = await import("./kiln-tx-live");
  return lockWithWallet(input.wallet, input.terms, input.feeLovelace, input.protection);
}
