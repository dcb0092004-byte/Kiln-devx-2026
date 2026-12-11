import {
  SETTINGS_TOKEN_NAME, settingsDatumToData, settingsScriptAddress, settingsTypedScript,
  smartWalletScript, smartWalletScriptAddress, walletConfigToData, walletDatumToData, walletDepositParts,
} from "@contracts-library/meshjs";
import {
  DEFAULT_PROTOCOL_PARAMETERS, DEFAULT_V1_COST_MODEL_LIST, DEFAULT_V2_COST_MODEL_LIST,
  DEFAULT_V3_COST_MODEL_LIST, OfflineFetcher, output, pubKeyAddress, resolveScriptHash,
  scriptAddress, serializeAddressObj, serializeData, toMeshUtxo, TxBuilder, type UTxO,
} from "@meshsdk/core";
import type { WalletPlan } from "./plan";
import { walletFundingParts } from "./transaction";

const hash = (byte: string) => byte.repeat(32);
const owner = "12".repeat(28);
const signingAddress = serializeAddressObj(pubKeyAddress(owner), 0);
const destination = serializeAddressObj(scriptAddress("34".repeat(28)), 0);
const feeAddress = serializeAddressObj(pubKeyAddress("56".repeat(28)), 0);
const auth = { kind: "key" as const, hash: owner };
const openingBalance = 1_500_000n;

export async function evaluatePreview(plan: WalletPlan, signerKeyHash = owner) {
  const settingsScript = settingsTypedScript({
    seedUtxo: { txHash: hash("11"), outputIndex: 0 },
    proposeAuth: auth, applyAuth: auth, applyDelay: 0, settingsTokenName: SETTINGS_TOKEN_NAME,
  });
  const settingsPolicy = resolveScriptHash(settingsScript.code, settingsScript.version);
  const settingsUtxo: UTxO = {
    input: { txHash: hash("22"), outputIndex: 0 },
    output: {
      address: settingsScriptAddress(settingsScript, 0),
      amount: [
        { unit: "lovelace", quantity: "5000000" },
        { unit: settingsPolicy + SETTINGS_TOKEN_NAME, quantity: "1" },
      ],
      plutusData: serializeData(settingsDatumToData({
        current: walletConfigToData({ members: [owner], threshold: 1 }), next: null, nextApply: null,
      })),
    },
  };
  const walletTokenName = "aa";
  const script = smartWalletScript({
    seedUtxo: { txHash: hash("33"), outputIndex: 0 },
    settingsPolicy, settingsTokenName: SETTINGS_TOKEN_NAME, walletTokenName, admin: auth,
  });
  const walletAddress = smartWalletScriptAddress(script, 0);
  const walletNft = resolveScriptHash(script.code, script.version) + walletTokenName;
  const datum = { spenders: [], depositors: [] };
  const walletUtxo: UTxO = {
    input: { txHash: hash("44"), outputIndex: 0 },
    output: {
      address: walletAddress,
      amount: [{ unit: "lovelace", quantity: openingBalance.toString() }, { unit: walletNft, quantity: "1" }],
      plutusData: serializeData(walletDatumToData(datum)),
    },
  };
  const signerUtxos: UTxO[] = [0, 1].map(outputIndex => ({
    input: { txHash: hash("55"), outputIndex },
    output: { address: signingAddress, amount: [{ unit: "lovelace", quantity: outputIndex ? "10000000" : "500000000" }] },
  }));
  const fetcher = new OfflineFetcher("preprod");
  fetcher.addUTxOs([settingsUtxo, walletUtxo, ...signerUtxos]);
  const builder = new TxBuilder({
    network: "preprod", provider: fetcher as never,
    params: DEFAULT_PROTOCOL_PARAMETERS,
    costModels: [DEFAULT_V1_COST_MODEL_LIST, DEFAULT_V2_COST_MODEL_LIST, DEFAULT_V3_COST_MODEL_LIST],
  });
  const payer = { changeAddress: signingAddress, utxos: signerUtxos };
  const depositAmount = BigInt(plan.walletBalance) - openingBalance;
  const deposit = await builder.build(walletDepositParts({
    script, datum, walletUtxo, deposit: [{ unit: "lovelace", quantity: depositAmount.toString() }],
  }), { payer });
  const funded = deposit.outputs.find(output => output.address === walletAddress);
  if (funded?.value[walletNft] !== 1n || funded.value.lovelace !== BigInt(plan.walletBalance) || deposit.redeemers.length !== 1) {
    throw new Error("Unexpected deposit output");
  }

  const collateral = BigInt(plan.collateralLovelace);
  const built = await builder.build([
    ...walletFundingParts({ script, settingsUtxo, walletUtxo: toMeshUtxo(funded), datum }, signerKeyHash, destination, collateral),
    output({ label: "destination", address: destination, value: { lovelace: collateral } }),
    BigInt(plan.feeLovelace) > 0n && output({ label: "origination fee", address: feeAddress, value: { lovelace: BigInt(plan.feeLovelace) } }),
  ], { payer, after: deposit });

  const receiver = built.outputs.find(output => output.address === destination);
  const continuation = built.outputs.find(output => output.address === walletAddress);
  if (receiver?.value.lovelace !== collateral || continuation?.value[walletNft] !== 1n ||
    continuation.value.lovelace !== BigInt(plan.walletAfter) || built.redeemers.length !== 1) {
    throw new Error("Unexpected transaction outputs");
  }
  return {
    evaluated: true as const,
    depositLovelace: depositAmount.toString(),
    networkFee: built.fee.toString(),
    outputs: [
      { label: "Collateral destination", lovelace: receiver.value.lovelace.toString() },
      { label: "Smart Wallet continuation", lovelace: continuation.value.lovelace.toString() },
    ],
  };
}
