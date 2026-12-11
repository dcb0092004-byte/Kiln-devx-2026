import { newNonce, QUOTE_TTL_MS, RECEIVE_ASSET_FOR, type ReceiveChain, type Terms, toBaseUnits } from "@kiln/shared";

/**
 * The mock Solver fails the deliver stage for this nonce (solver/README.md).
 * The Review page offers it only when the lock is simulated, to show that screen.
 */
export const MOCK_FAILURE_NONCE = "fa".repeat(16);

/** The terms the Review page locks (dev plan L6): a 10-minute quote, a fresh nonce. */
export function buildTerms(input: {
  marketId: string;
  amountUsdc: string;
  collateralAda: number;
  receiveChain: ReceiveChain;
  receiveAddress: string;
  ownerAddress: string;
  now?: number;
  nonce?: string;
}): Terms {
  return {
    version: 1,
    marketId: input.marketId,
    borrowAsset: "USDC",
    borrowAmount: toBaseUnits(input.amountUsdc),
    collateralLovelace: (BigInt(input.collateralAda) * 1_000_000n).toString(),
    receiveChain: input.receiveChain,
    receiveAddress: input.receiveAddress.trim(),
    receiveAsset: RECEIVE_ASSET_FOR[input.receiveChain],
    ownerAddress: input.ownerAddress,
    expiresAt: (input.now ?? Date.now()) + QUOTE_TTL_MS,
    nonce: input.nonce ?? newNonce(),
  };
}
