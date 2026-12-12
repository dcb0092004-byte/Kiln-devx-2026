import { SETTINGS_TOKEN_NAME, settingsScript, settingsScriptAddress, smartWalletScript,
  smartWalletScriptAddress, walletDatumToData } from "@contracts-library/meshjs";
import { resolveScriptHash, serializeData } from "@meshsdk/core";
import type { KilnProvider } from "./contract.js";
import { paymentKeyHashOf } from "./kiln.js";

type Seed = { txHash: string; outputIndex: number };
export type WalletDeployment = {
  ownerAddress: string;
  settingsSeed: Seed;
  walletSeed: Seed;
  walletTokenName: string;
};

/** Only the owner-controlled Preprod demo wallet with no additional spenders. */
export async function resolveSmartWallet(provider: KilnProvider, config: WalletDeployment, owner: string) {
  if (owner !== config.ownerAddress) throw new Error("Smart Wallet owner mismatch");
  const auth = { kind: "key" as const, hash: paymentKeyHashOf(owner) };
  const settings = settingsScript({ seedUtxo: config.settingsSeed, proposeAuth: auth, applyAuth: auth,
    applyDelay: 0, settingsTokenName: SETTINGS_TOKEN_NAME });
  const settingsPolicy = resolveScriptHash(settings.code, settings.version);
  const script = smartWalletScript({ seedUtxo: config.walletSeed, settingsPolicy, settingsTokenName: SETTINGS_TOKEN_NAME,
    walletTokenName: config.walletTokenName, admin: auth });
  const nft = resolveScriptHash(script.code, script.version) + config.walletTokenName;
  async function unique(address: string, unit: string) {
    const rows = (await provider.fetchAddressUTxOs(address, unit))
      .filter(row => row.output.amount.some(a => a.unit === unit && a.quantity === "1"));
    if (rows.length !== 1) throw new Error("Smart Wallet state unavailable");
    return rows[0]!;
  }
  const [settingsUtxo, walletUtxo] = await Promise.all([
    unique(settingsScriptAddress(settings, 0), settingsPolicy + SETTINGS_TOKEN_NAME),
    unique(smartWalletScriptAddress(script, 0), nft),
  ]);
  const datum = { spenders: [], depositors: [] };
  if (walletUtxo.output.plutusData !== serializeData(walletDatumToData(datum))) {
    throw new Error("Unexpected Smart Wallet permissions");
  }
  const balance = BigInt(walletUtxo.output.amount.find(a => a.unit === "lovelace")?.quantity ?? 0);
  return { balance, source: { script, settingsUtxo, walletUtxo, datum } };
}
