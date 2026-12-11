import { walletSpendParts, type WalletSpendParams } from "@contracts-library/meshjs";
import type { PartEntry } from "@meshsdk/core";

export type SmartWalletSource = Pick<
  WalletSpendParams, "script" | "walletUtxo" | "settingsUtxo" | "datum" | "spenderScripts"
>;

/** Compose these parts with the receiver's output and any mint or datum it requires. */
export function walletFundingParts(
  wallet: SmartWalletSource,
  signerKeyHash: string,
  targetAddress: string,
  collateralLovelace: bigint,
): PartEntry[] {
  const funds = wallet.walletUtxo.output.amount;
  const value = BigInt(funds.find(asset => asset.unit === "lovelace")?.quantity ?? "0");
  if (collateralLovelace <= 0n || value <= collateralLovelace) {
    throw new Error("The Smart Wallet needs funds for the lock and its continuation output.");
  }
  const parts = walletSpendParts({
    ...wallet,
    payoutAddress: targetAddress,
    payoutAmount: [{ unit: "lovelace", quantity: collateralLovelace.toString() }],
    changeAmount: funds.map(asset => asset.unit === "lovelace"
      ? { ...asset, quantity: (value - collateralLovelace).toString() }
      : asset),
    signers: [signerKeyHash],
  });
  // The caller creates the receiving output. The wallet continuation carries its own label.
  return parts.filter(part => !part || !("kind" in part) || part.kind !== "output" || part.label !== undefined);
}
