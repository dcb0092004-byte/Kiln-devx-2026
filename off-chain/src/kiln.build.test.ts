import { readFileSync } from "node:fs";

import { settingsDatumToData } from "@contracts-library/meshjs";
import {
  DEFAULT_PROTOCOL_PARAMETERS,
  DEFAULT_V1_COST_MODEL_LIST,
  DEFAULT_V2_COST_MODEL_LIST,
  DEFAULT_V3_COST_MODEL_LIST,
  deserializeDatum,
  OfflineFetcher,
  serializeData,
  type UTxO,
} from "@meshsdk/core";
import { newNonce, termsCommitment, type Terms } from "@kiln/shared";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./contract.js";
import {
  decodeLockDatumCbor,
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
    const kiln = contract();
    const { policyId, lockAddress } = kiln.getScripts();
    const commitment = "c6".repeat(32);
    const refundAfter = Date.now() - 60_000;
    const lockUtxo: UTxO = {
      input: { txHash: hex("33"), outputIndex: 0 },
      output: {
        address: lockAddress,
        amount: [
          { unit: "lovelace", quantity: "250000000" },
          { unit: receiptUnit(policyId, commitment), quantity: "1" },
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
