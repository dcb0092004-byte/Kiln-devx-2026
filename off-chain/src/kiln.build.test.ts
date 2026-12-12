import { readFileSync } from "node:fs";

import { settingsDatumToData, SETTINGS_TOKEN_NAME, settingsScriptAddress, settingsTypedScript,
  smartWalletScript, smartWalletScriptAddress, walletConfigToData, walletDatumToData } from "@contracts-library/meshjs";
import {
  DEFAULT_PROTOCOL_PARAMETERS,
  DEFAULT_V1_COST_MODEL_LIST,
  DEFAULT_V2_COST_MODEL_LIST,
  DEFAULT_V3_COST_MODEL_LIST,
  deserializeDatum,
  OfflineFetcher,
  resolveScriptHash,
  serializeData,
  toMeshUtxo,
  type UTxO,
} from "@meshsdk/core";
import { newNonce, termsCommitment, type Terms } from "@kiln/shared";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { protectionPrice } from "./protection.js";
import { hasBundledBlueprint } from "./contract.js";
import {
  decodeLockDatumCbor,
  decodeLockDatum,
  paymentKeyHashOf,
  earliestRefundAfter,
  KilnContract,
  type KilnDeployment,
  lockDatumData,
  receiptUnit,
} from "./kiln.js";
import { protocolSettingsData, settingsRefFor } from "./settings.js";

// Builds the real Lock and Refund transactions offline: fake UTxOs in an
// OfflineFetcher, default protocol parameters, and Mesh's local evaluator,
// which RUNS the kiln validator. A green run means the transactions the
// contract builds pass the on-chain checks. Nothing is signed or submitted;
// the devnet integration test (kiln.integration.test.ts) does that.

const bundled = hasBundledBlueprint();
const vectors = JSON.parse(
  readFileSync(new URL("../../shared/test-vectors.json", import.meta.url), "utf-8"),
).vectors as { terms: Terms }[];
const OWNER = vectors[0]!.terms.ownerAddress; // key hash 0102...1c
const STRANGER = vectors[2]!.terms.ownerAddress; // key hash abab...ab
const SOLVER_PKH = "cd".repeat(28);
const hex = (byte: string) => byte.repeat(32);

const settingsDeployment = {
  seedUtxo: { txHash: hex("00"), outputIndex: 0 },
  authKeyHash: "00".repeat(28),
  applyDelay: 0,
};
const settings = settingsRefFor(settingsDeployment, 0);
const deployment: KilnDeployment = {
  network: "preprod",
  settings,
  minFeeLovelace: "1500000",
  minRefundDelayMs: 3_600_000,
  solverPkh: SOLVER_PKH,
};

function settingsUtxo(paused: boolean): UTxO {
  return {
    input: { txHash: hex("11"), outputIndex: 0 },
    output: {
      address: settings.address,
      amount: [
        { unit: "lovelace", quantity: "5000000" },
        { unit: settings.policyId + settings.tokenName, quantity: "1" },
      ],
      plutusData: serializeData(
        settingsDatumToData({ current: protocolSettingsData(paused), next: null, nextApply: null }),
      ),
    },
  };
}

function walletUtxos(address: string): UTxO[] {
  return [
    {
      input: { txHash: hex("22"), outputIndex: 0 },
      output: { address, amount: [{ unit: "lovelace", quantity: "1000000000" }] },
    },
    {
      input: { txHash: hex("22"), outputIndex: 1 },
      output: { address, amount: [{ unit: "lovelace", quantity: "10000000" }] },
    },
  ];
}

function contract(options: { paused?: boolean; payer?: string } = {}): KilnContract {
  const fetcher = new OfflineFetcher("preprod");
  fetcher.addUTxOs([settingsUtxo(options.paused ?? false)]);
  const payer = options.payer ?? OWNER;
  return new KilnContract({
    provider: fetcher as never, // reads only; nothing is submitted here
    network: "preprod",
    wallet: { changeAddress: payer, utxos: walletUtxos(payer) },
    deployment,
    params: DEFAULT_PROTOCOL_PARAMETERS,
    costModels: [DEFAULT_V1_COST_MODEL_LIST, DEFAULT_V2_COST_MODEL_LIST, DEFAULT_V3_COST_MODEL_LIST],
  });
}

function freshTerms(now: number): Terms {
  return {
    version: 1,
    marketId: "aave-v3-sepolia-usdc",
    borrowAsset: "USDC",
    borrowAmount: "25000000",
    collateralLovelace: "250000000",
    receiveChain: "cardano-preprod",
    receiveAddress: OWNER,
    receiveAsset: "USDCx",
    ownerAddress: OWNER,
    expiresAt: now + 10 * 60_000,
    nonce: newNonce(),
  };
}

describe.runIf(bundled)("Lock and Refund built offline, validator evaluated", () => {
  it("builds a lock that the validator accepts", async () => {
    const now = Date.now();
    const terms = freshTerms(now);
    const kiln = contract();
    const refundAfterMs = earliestRefundAfter(deployment, terms, now);
    const built = await kiln.buildLock({ terms, feeLovelace: 2_000_000n, refundAfterMs, now });

    const { policyId, lockAddress } = kiln.getScripts();
    const commitment = termsCommitment(terms);
    const lock = built.outputs.find((o) => o.address === lockAddress);
    expect(lock, "lock output").toBeDefined();
    expect(lock!.value[receiptUnit(policyId, commitment)]).toBe(1n);
    expect(lock!.value.lovelace).toBe(250_000_000n);
    const datum = lock!.datum?.type === "inline" ? decodeLockDatumCbor(lock!.datum.data.content) : null;
    if (datum === null) throw new Error("the lock output has no inline datum");
    expect(datum.termsCommitment).toBe(commitment);
    expect(datum.owner).toBe("0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c");
    expect(datum.refundAfter).toBe(BigInt(refundAfterMs));
    expect(built.redeemers.length).toBe(1); // the mint
    const fee = built.outputs.find((o) => o.address === kiln.getScripts().feeAddress);
    expect(fee?.value.lovelace).toBe(2_000_000n);
  });

  it("is rejected by the validator while the protocol is paused", async () => {
    const now = Date.now();
    const terms = freshTerms(now);
    await expect(
      contract({ paused: true }).buildLock({
        terms,
        feeLovelace: 2_000_000n,
        refundAfterMs: earliestRefundAfter(deployment, terms, now),
        now,
      }),
    ).rejects.toThrow();
  });

  it("refuses to lock for an owner who is not the payer", async () => {
    const now = Date.now();
    const terms = { ...freshTerms(now), ownerAddress: STRANGER };
    await expect(
      contract().buildLock({
        terms,
        feeLovelace: 2_000_000n,
        refundAfterMs: earliestRefundAfter(deployment, terms, now),
        now,
      }),
    ).rejects.toThrow(/ownerAddress/);
  });

  describe("refund", () => {
    // Vitest collects skipped suites too. Delay script lookup until the suite runs.
    let kiln: KilnContract;
    let lockAddress: string;
    let lockUtxo: UTxO;
    const commitment = "c6".repeat(32);
    const refundAfter = Date.now() - 60_000;
    beforeAll(() => {
      kiln = contract();
      const scripts = kiln.getScripts();
      lockAddress = scripts.lockAddress;
      lockUtxo = {
        input: { txHash: hex("33"), outputIndex: 0 },
        output: {
          address: lockAddress,
          amount: [
            { unit: "lovelace", quantity: "250000000" },
            { unit: receiptUnit(scripts.policyId, commitment), quantity: "1" },
          ],
          plutusData: serializeData(
            lockDatumData({
              owner: "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c",
              collateral: 250_000_000n,
              borrowAmount: 25_000_000n,
              fee: 2_000_000n,
              termsCommitment: commitment,
              refundAfter: BigInt(refundAfter),
            }),
          ),
        },
      };
    });

    it("builds a refund that the validator accepts, paused or not", async () => {
      for (const paused of [false, true]) {
        const built = await contract({ paused }).buildRefund(lockUtxo);
        expect(built.redeemers.length).toBe(2); // spend + burn
        expect(built.outputs.some((o) => o.address === lockAddress)).toBe(false);
      }
    });

    it("refuses before refund_after, and for anyone but the owner", async () => {
      await expect(kiln.buildRefund(lockUtxo, { now: refundAfter - 1 })).rejects.toThrow(
        /Refund opens/,
      );
      await expect(contract({ payer: STRANGER }).buildRefund(lockUtxo)).rejects.toThrow(/owner/);
    });

    it("decodes what it encoded", () => {
      const raw = deserializeDatum(lockUtxo.output.plutusData!);
      expect(raw.fields).toHaveLength(6);
    });
  });
});

describe.runIf(bundled)("one-shot protection", () => {
  const owner = paymentKeyHashOf(OWNER);
  const auth = { kind: "key" as const, hash: owner };
  const settingsScript = settingsTypedScript({
    seedUtxo: { txHash: hex("11"), outputIndex: 0 },
    proposeAuth: auth, applyAuth: auth, applyDelay: 0, settingsTokenName: SETTINGS_TOKEN_NAME,
  });
  const settingsPolicy = resolveScriptHash(settingsScript.code, settingsScript.version);
  const settingsUtxo: UTxO = {
    input: { txHash: hex("88"), outputIndex: 0 },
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
    seedUtxo: { txHash: hex("33"), outputIndex: 0 },
    settingsPolicy, settingsTokenName: SETTINGS_TOKEN_NAME, walletTokenName, admin: auth,
  });
  const walletAddress = smartWalletScriptAddress(script, 0);
  const walletNft = resolveScriptHash(script.code, script.version) + walletTokenName;
  const datum = { spenders: [], depositors: [] };
  const walletUtxo: UTxO = {
    input: { txHash: hex("44"), outputIndex: 0 },
    output: {
      address: walletAddress,
      amount: [{ unit: "lovelace", quantity: "300000000" }, { unit: walletNft, quantity: "1" }],
      plutusData: serializeData(walletDatumToData(datum)),
    },
  };

  const smartWallet = { script, settingsUtxo, walletUtxo, datum };
  const now = Date.now();
  const terms = freshTerms(now);
  const refundAfterMs = earliestRefundAfter(deployment, terms, now);
  const reserve = { amount: 32_051_283n, expiresAt: refundAfterMs };
  const input = { smartWallet, terms, feeLovelace: 1_500_000n, now, refundAfterMs, reserve };

  it("creates the selected lock and grant from the signing wallet without a Smart Wallet input", async () => {
    const user = contract();
    const built = await user.buildLock({ terms, feeLovelace: input.feeLovelace, now, refundAfterMs, reserve });
    const { lockAddress, feeAddress } = user.getScripts();
    expect(built.signers.keyHashes).toEqual([owner]);
    expect(built.outputs.some(o => o.address === walletAddress)).toBe(false);
    const lock = toMeshUtxo(built.outputs.find(o => o.address === lockAddress)!);
    const grant = toMeshUtxo(built.outputs.find(o => o.address === user.getReserveScript().address)!);
    expect(decodeLockDatum(lock).collateral).toBe(BigInt(terms.collateralLovelace));
    expect(grant.output.amount).toEqual([{ unit: "lovelace", quantity: String(reserve.amount) }]);
    const executor = contract({ payer: feeAddress });
    const topUp = await executor.buildTopUp(lock, grant, 150_000n, now);
    const next = toMeshUtxo(topUp.outputs.find(o => o.address === lockAddress)!);
    expect(decodeLockDatum(next)).toEqual({ ...decodeLockDatum(lock), collateral: BigInt(terms.collateralLovelace) + reserve.amount });
    await user.buildCancelReserve(grant);
  });

  it("moves the signed reserve to the original lock with only the Solver as payer", async () => {
    const user = contract();
    const built = await user.buildLock(input);
    const { lockAddress, feeAddress } = user.getScripts();
    const wallet = built.outputs.find(o => o.address === walletAddress)!;
    expect(wallet.value[walletNft]).toBe(1n);
    expect(wallet.value.lovelace).toBe(17_948_717n);
    const lock = toMeshUtxo(built.outputs.find(o => o.address === lockAddress)!);
    const funds = toMeshUtxo(built.outputs.find(o => o.address === user.getReserveScript().address)!);
    const executor = contract({ payer: feeAddress });
    const topUp = await executor.buildTopUp(lock, funds, 150_000n, now);
    expect(built.signers.keyHashes).toEqual([owner]);
    expect(topUp.signers.keyHashes).toEqual([SOLVER_PKH]);
    expect(topUp.redeemers).toHaveLength(2);
    const next = toMeshUtxo(topUp.outputs.find(o => o.address === lockAddress)!);
    expect(executor.isLock(next)).toBe(true);
    expect(decodeLockDatum(next)).toEqual({ ...decodeLockDatum(lock), collateral: 282_051_283n });
    expect(next.output.amount).toContainEqual({ unit: "lovelace", quantity: "282051283" });
    await expect(executor.buildTopUp(next, funds, 150_000n)).rejects.toThrow(/original/);
    await expect(executor.buildTopUp(lock, funds, 400_000n)).rejects.toThrow(/health factor/);
    await expect(executor.buildTopUp(lock, funds, 150_000n, refundAfterMs)).rejects.toThrow(/expired/);
    await expect(user.buildTopUp(lock, funds, 150_000n)).rejects.toThrow(/Solver/);
    await expect(executor.buildCancelReserve(funds)).rejects.toThrow();
    await contract({ paused: true }).buildCancelReserve(funds);
    await user.buildRefund(next, { now: refundAfterMs });
  });
});

it.runIf(bundled)("stops a stale deployment before the user can sign a lock", () => {
  expect(() => new KilnContract({
    provider: undefined as never, network: "preprod", deployment: { ...deployment, policyId: "00".repeat(28) },
  })).toThrow(/does not match/);
});

it("triggers only on matching, delivered orders from a live Solver below HF 1", async () => {
  const id = hex("98");
  const terms = freshTerms(Date.now());
  const lock = { owner: paymentKeyHashOf(OWNER), collateral: 250_000_000n, borrowAmount: 25_000_000n,
    fee: 1_500_000n, termsCommitment: termsCommitment(terms), refundAfter: 1_900_000_000_000n };
  const stages = ["lock", "borrow", "deliver"].map(name => ({ name, txHash: id, state: "confirmed" }));
  const health = { ok: true, mock: false };
  const config = { simulatedPrice: true, liquidationThreshold: 0.65, adaUsdPrice: 0.4 };
  const order = { id, lockTxHash: id, terms, stages };
  const check = () => protectionPrice(new URL("http://localhost:8787"), id, lock);
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async url => {
    const path = new URL(String(url)).pathname;
    return Response.json(path === "/health" ? health : path === "/config" ? config : order);
  });
  try {
    expect(await check()).toBeUndefined();
    const demoResponse = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith("/reserve-watch")) {
        expect(init?.method).toBe("POST");
        expect(JSON.parse(String(init?.body))).toMatchObject({ commitment: lock.termsCommitment, reserveLovelace: "32051283" });
        return Response.json({ trigger: true });
      }
      return Response.json(path === "/health" ? { ...health, priceDemo: true } : path === "/config" ? config : order);
    });
    expect(await protectionPrice(new URL("http://127.0.0.1:8787"), id, lock,
      { amount: 32_051_283n, expiresAt: Number(lock.refundAfter) })).toBe(150_000n);
    expect(await check()).toBeUndefined();
    demoResponse.mockImplementation(async url => {
      const path = new URL(String(url)).pathname;
      return Response.json(path === "/health" ? health : path === "/config" ? config : order);
    });
    config.adaUsdPrice = 0.15;
    stages[2]!.state = "submitted";
    expect(await check()).toBeUndefined();
    stages[2]!.state = "confirmed";
    expect(await check()).toBe(150_000n);
    lock.collateral += 1n;
    await expect(check()).rejects.toThrow(/lock amounts/);
    lock.collateral -= 1n;
    health.mock = true;
    await expect(check()).rejects.toThrow(/live Solver/);
    health.mock = false;
    order.lockTxHash = hex("99");
    await expect(check()).rejects.toThrow(/does not match/);
  } finally {
    spy.mockRestore();
  }
});
