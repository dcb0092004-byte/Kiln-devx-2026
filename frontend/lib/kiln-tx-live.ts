import { KilnError, type Terms } from "@kiln/shared";
// BlockfrostProvider from kiln-off-chain: the same MeshJS copy as KilnContract.
import {
  BlockfrostProvider,
  decodeSettings,
  earliestRefundAfter,
  findSettingsUtxo,
  hasBundledBlueprint,
  KilnContract,
} from "kiln-off-chain";

import { bundledDeployment } from "./deployment.generated";
import { CARDANO_PROVIDER_URL } from "./env";
import { isWalletRefusal, toKilnError } from "./errors";
import type { Cip30Api } from "./wallet";

// The real lock (dev plan D6): kiln-off-chain builds it against the deployment
// bundled at build time (deployments/preprod.json), the CIP-30 wallet signs,
// then submits. Errors map to the shared codes the pages explain.

export async function lockWithWallet(api: Cip30Api, terms: Terms, feeLovelace: bigint): Promise<{ txHash: string }> {
  if (!hasBundledBlueprint()) {
    throw new KilnError("INTERNAL", "This build has no Kiln blueprint: build on-chain, then off-chain, then the frontend");
  }
  if (bundledDeployment === null) {
    throw new KilnError("INTERNAL", "This build has no deployments/preprod.json (dev plan D5)");
  }
  if (CARDANO_PROVIDER_URL === "") {
    throw new KilnError("INTERNAL", "Set NEXT_PUBLIC_CARDANO_PROVIDER_URL to a preprod Blockfrost-compatible URL");
  }
  if ((await api.getNetworkId()) !== 0) {
    throw new KilnError("NETWORK_ERROR", "Switch your wallet to the Preprod test network");
  }

  const deployment = bundledDeployment;
  const provider = new BlockfrostProvider(CARDANO_PROVIDER_URL);

  // A paused protocol rejects new locks on chain: say so before the wallet asks.
  try {
    const settings = await findSettingsUtxo(provider, deployment.settings);
    if (settings?.output.plutusData && decodeSettings(settings.output.plutusData).state.paused) {
      throw new KilnError("PROTOCOL_PAUSED", "Kiln is paused: new locks are refused (refunds still work)");
    }
  } catch (err) {
    if (err instanceof KilnError) throw err;
    throw new KilnError("NETWORK_ERROR", `Could not read Kiln's settings: ${(err as Error).message}`);
  }

  const kiln = new KilnContract({ provider, network: "preprod", wallet: api, deployment });
  const now = Date.now();
  const min = BigInt(deployment.minFeeLovelace);
  let built;
  try {
    built = await kiln.buildLock({
      terms,
      feeLovelace: feeLovelace > min ? feeLovelace : min,
      refundAfterMs: earliestRefundAfter(deployment, terms, now),
      now,
    });
  } catch (err) {
    throw toKilnError(err);
  }
  try {
    await built.sign();
  } catch (err) {
    if (isWalletRefusal(err)) throw new KilnError("SIGN_REJECTED", "You declined the signature in your wallet");
    throw toKilnError(err);
  }
  try {
    await built.submit();
  } catch (err) {
    throw new KilnError("NETWORK_ERROR", `The lock was signed but not accepted: ${(err as Error).message}`);
  }
  return { txHash: built.txHash };
}
