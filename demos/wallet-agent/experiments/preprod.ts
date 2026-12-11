import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  launchParts, SETTINGS_TOKEN_NAME, settingsScript, settingsScriptAddress, smartWalletScript,
  smartWalletScriptAddress, walletConfigToData, walletDepositParts, walletMintParts,
} from "@contracts-library/meshjs";
import {
  deserializeAddress, KoiosProvider, MeshWallet, output, resolveScriptHash, TxBuilder,
  type PartEntry, type UTxO,
} from "@meshsdk/core";
import { walletFundingParts } from "../src/smart-wallet/transaction.js";

type Stage = "settings" | "createWallet" | "deposit" | "withdraw";
type Checkpoint = {
  ownerAddress: string;
  recipient: string;
  settingsSeed?: UTxO["input"];
  walletSeed?: UTxO["input"];
  transactions: Partial<Record<Stage, string>>;
};

const path = resolve(process.env.PREPROD_WALLET_RESULT ?? ".runs/preprod.json");
const recipient = process.env.PREPROD_WALLET_RECIPIENT ?? "";
const mnemonic = process.env.PREPROD_WALLET_MNEMONIC?.trim().split(/\s+/);
assert.ok(mnemonic && mnemonic.length >= 12, "Provide PREPROD_WALLET_MNEMONIC");
assert.ok(recipient.startsWith("addr_test1") && deserializeAddress(recipient).pubKeyHash, "Provide a testnet payment-key recipient");

const provider = new KoiosProvider("preprod");
const wallet = new MeshWallet({
  networkId: 0, fetcher: provider, submitter: provider, key: { type: "mnemonic", words: mnemonic },
});
await wallet.init();
const ownerAddress = await wallet.getChangeAddress();
assert.notEqual(recipient, ownerAddress, "Use a separate recipient for the withdrawal proof");
const ownerKey = deserializeAddress(ownerAddress).pubKeyHash;
assert.ok(ownerKey);
const state: Checkpoint = existsSync(path)
  ? JSON.parse(readFileSync(path, "utf8"))
  : { ownerAddress, recipient, transactions: {} };
assert.equal(state.ownerAddress, ownerAddress);
assert.equal(state.recipient, recipient);
mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
const save = () => writeFileSync(path, JSON.stringify(state, null, 2) + "\n", { mode: 0o600 });
const auth = { kind: "key" as const, hash: ownerKey };
const datum = { spenders: [], depositors: [] };

async function waitFor<T>(read: () => Promise<T | undefined>, description: string): Promise<T> {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    const result = await read();
    if (result !== undefined) return result;
    await delay(5000);
  }
  throw new Error("Timed out waiting for " + description);
}

function atSeed(utxos: UTxO[], input: UTxO["input"]): UTxO {
  const result = utxos.find(candidate => candidate.input.txHash === input.txHash && candidate.input.outputIndex === input.outputIndex);
  assert.ok(result, "The recorded seed UTxO is unavailable");
  return result;
}

async function submit(stage: Stage, parts: () => PartEntry[] | Promise<PartEntry[]>) {
  const prior = state.transactions[stage];
  if (prior) return prior;
  const builder = new TxBuilder({ network: "preprod", provider });
  const built = await builder.build(await parts(), { payer: wallet });
  await built.sign();
  state.transactions[stage] = built.txHash;
  save();
  await built.submit();
  console.log(stage, "submitted", built.txHash);
  return built.txHash;
}

function live(address: string, txHash: string, token?: string) {
  return waitFor(async () => {
    const utxos = await provider.fetchAddressUTxOs(address);
    return utxos.find(item => item.input.txHash === txHash &&
      (!token || item.output.amount.some(asset => asset.unit === token && asset.quantity === "1")));
  }, "UTxO from " + txHash);
}

const lovelace = (utxo: UTxO) => BigInt(utxo.output.amount.find(asset => asset.unit === "lovelace")?.quantity ?? "0");
if (!state.settingsSeed) {
  const utxos = await provider.fetchAddressUTxOs(ownerAddress);
  assert.ok(utxos.length >= 2, "Fund the test signer and give it a separate ADA-only collateral UTxO");
  state.settingsSeed = utxos.reduce((largest, candidate) => lovelace(candidate) > lovelace(largest) ? candidate : largest).input;
  save();
}
const settings = settingsScript({
  seedUtxo: state.settingsSeed, proposeAuth: auth, applyAuth: auth, applyDelay: 0, settingsTokenName: SETTINGS_TOKEN_NAME,
});
const settingsPolicy = resolveScriptHash(settings.code, settings.version);
const settingsTx = await submit("settings", async () => launchParts({
  script: settings,
  seedUtxo: atSeed(await provider.fetchAddressUTxOs(ownerAddress), state.settingsSeed!),
  datum: { current: walletConfigToData({ members: [ownerKey], threshold: 1 }), next: null, nextApply: null },
  applyAuth: auth, networkId: 0,
}));
const settingsUtxo = await live(settingsScriptAddress(settings, 0), settingsTx, settingsPolicy + SETTINGS_TOKEN_NAME);
console.log("Settings confirmed", settingsTx);

if (!state.walletSeed) {
  const utxos = await provider.fetchAddressUTxOs(ownerAddress);
  state.walletSeed = utxos.reduce((largest, candidate) => lovelace(candidate) > lovelace(largest) ? candidate : largest).input;
  save();
}
const walletTokenName = Buffer.from("KilnDemo").toString("hex");
const script = smartWalletScript({
  seedUtxo: state.walletSeed, settingsPolicy, settingsTokenName: SETTINGS_TOKEN_NAME, walletTokenName, admin: auth,
});
const address = smartWalletScriptAddress(script, 0);
const asset = resolveScriptHash(script.code, script.version) + walletTokenName;
const creationTx = await submit("createWallet", async () => walletMintParts({
  script, walletTokenName, seedUtxo: atSeed(await provider.fetchAddressUTxOs(ownerAddress), state.walletSeed!),
  datum, admin: auth, networkId: 0,
}));
const depositAmount = 20_000_000n;
const withdrawalAmount = 5_000_000n;
let initial: bigint;
if (!state.transactions.deposit) {
  initial = lovelace(await live(address, creationTx, asset));
} else {
  const creationOutput = (await provider.fetchUTxOs(creationTx)).find(utxo =>
    utxo.output.address === address && utxo.output.amount.some(named => named.unit === asset && named.quantity === "1"));
  assert.ok(creationOutput, "The wallet creation output is unavailable");
  initial = lovelace(creationOutput);
}
console.log("Wallet confirmed", creationTx, address, initial.toString());

const depositTx = await submit("deposit", async () => walletDepositParts({
  script, datum, walletUtxo: await live(address, creationTx, asset),
  deposit: [{ unit: "lovelace", quantity: depositAmount.toString() }],
}));
const funded = state.transactions.withdraw
  ? (await provider.fetchUTxOs(depositTx)).find(utxo => utxo.output.address === address &&
      utxo.output.amount.some(named => named.unit === asset && named.quantity === "1"))
  : await live(address, depositTx, asset);
assert.ok(funded);
assert.equal(lovelace(funded), initial + depositAmount);
console.log("Wallet deposit confirmed", depositTx, lovelace(funded).toString());

const withdrawalTx = await submit("withdraw", () => [
  ...walletFundingParts({ script, datum, walletUtxo: funded, settingsUtxo }, ownerKey, recipient, withdrawalAmount),
  output({ address: recipient, value: { lovelace: withdrawalAmount } }),
]);
const [payout, continuation] = await Promise.all([live(recipient, withdrawalTx), live(address, withdrawalTx, asset)]);
assert.equal(lovelace(payout), withdrawalAmount);
assert.equal(lovelace(continuation), initial + depositAmount - withdrawalAmount);
console.log(JSON.stringify({
  address, asset, settingsTx, creationTx, depositTx, withdrawalTx, recipient,
  initialLovelace: initial.toString(), depositedLovelace: depositAmount.toString(),
  paidLovelace: lovelace(payout).toString(), walletBalance: lovelace(continuation).toString(),
}, null, 2));
