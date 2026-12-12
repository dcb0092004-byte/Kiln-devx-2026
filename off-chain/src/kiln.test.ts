import { readFileSync } from "node:fs";

import { mConStr0, mConStr1, serializeData, type UTxO } from "@meshsdk/core";
import { KilnError, type Terms } from "@kiln/shared";
import { describe, expect, it } from "vitest";

import { hasBundledBlueprint } from "./contract.js";
import {
  decodeLockDatum,
  decodeLockDatumCbor,
  deriveKilnScripts,
  earliestRefundAfter,
  KilnContract,
  type KilnDeployment,
  kilnCompiledCode,
  type LockDatum,
  lockDatumData,
  lockDeadline,
  LOCK_TTL_MS,
  paymentKeyHashOf,
  receiptUnit,
} from "./kiln.js";
import { settingsRefFor } from "./settings.js";

// Offline tests: script derivation, datum encoding and argument checks need no
// wallet or network. The blueprint is bundled before tests run (npm "pretest").
const bundled = hasBundledBlueprint();

const vectors = JSON.parse(
  readFileSync(new URL("../../shared/test-vectors.json", import.meta.url), "utf-8"),
).vectors as { terms: Terms; commitment: string }[];
const TERMS = vectors[0]!.terms;
const OWNER_PKH = "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c";
const SOLVER_PKH = "abababababababababababababababababababababababababababab";

function deployment(overrides: Partial<KilnDeployment> = {}): KilnDeployment {
  return {
    network: "preprod",
    settings: settingsRefFor(
      {
        seedUtxo: { txHash: "00".repeat(32), outputIndex: 0 },
        authKeyHash: "00".repeat(28),
        applyDelay: 0,
      },
      0,
    ),
    minFeeLovelace: "1500000",
    minRefundDelayMs: 3_600_000,
    solverPkh: SOLVER_PKH,
    ...overrides,
  };
}

function offlineContract(withWallet = true): KilnContract {
  return new KilnContract({
    // The checks under test run before any provider or wallet call.
    provider: undefined as never,
    wallet: withWallet ? ({} as never) : undefined,
    network: "preprod",
    deployment: deployment(),
  });
}

const DATUM: LockDatum = {
  owner: OWNER_PKH,
  collateral: 250_000_000n,
  borrowAmount: 25_000_000n,
  fee: 2_000_000n,
  termsCommitment: vectors[0]!.commitment,
  refundAfter: 1_765_403_600_000n,
};

describe.runIf(bundled)("script derivation", () => {
  it("finds the kiln validator in the bundled blueprint", () => {
    expect(kilnCompiledCode().length).toBeGreaterThan(0);
  });

  it("derives a stable policy id and lock address", () => {
    const a = deriveKilnScripts(deployment(), "preprod");
    const b = deriveKilnScripts(deployment(), "preprod");
    expect(a).toEqual(b);
    expect(a.policyId).toMatch(/^[0-9a-f]{56}$/);
    expect(a.lockAddress.startsWith("addr_test1w")).toBe(true);
    expect(offlineContract().getScripts()).toEqual(a);
  });

  it("binds every parameter into the script", () => {
    const base = deriveKilnScripts(deployment(), "preprod").policyId;
    for (const changed of [
      deployment({ solverPkh: "cd".repeat(28) }),
      deployment({ minFeeLovelace: "1500001" }),
      deployment({ minRefundDelayMs: 30_000 }),
      deployment({ settings: { ...deployment().settings, tokenName: "00" } }),
    ]) {
      expect(deriveKilnScripts(changed, "preprod").policyId).not.toBe(base);
    }
  });
});

describe("lock datum", () => {
  it("round-trips through CBOR", () => {
    const cbor = serializeData(lockDatumData(DATUM));
    expect(decodeLockDatumCbor(cbor)).toEqual(DATUM);
  });

  it("rejects other shapes", () => {
    expect(() => decodeLockDatumCbor(serializeData(mConStr1([])))).toThrow(/Constr 0/);
    expect(() =>
      decodeLockDatumCbor(serializeData(lockDatumData({ ...DATUM, owner: "ab" }))),
    ).toThrow(/28 bytes/);
    expect(() =>
      decodeLockDatumCbor(serializeData(mConStr0([OWNER_PKH, 1n, 2n, 3n, "cd".repeat(32)]))),
    ).toThrow(/6 fields/);
  });
});

describe("paymentKeyHashOf", () => {
  it("reads base, enterprise and hex addresses", () => {
    expect(paymentKeyHashOf(TERMS.ownerAddress)).toBe(OWNER_PKH);
    expect(paymentKeyHashOf(vectors[2]!.terms.ownerAddress)).toBe("ab".repeat(28));
    expect(paymentKeyHashOf(`00${OWNER_PKH}${"65".repeat(28)}`)).toBe(OWNER_PKH);
    expect(paymentKeyHashOf(`60${OWNER_PKH}`)).toBe(OWNER_PKH);
  });

  it("rejects script addresses", () => {
    expect(() => paymentKeyHashOf(`70${OWNER_PKH}`)).toThrow(/key-hash/);
    if (bundled) {
      const { lockAddress } = deriveKilnScripts(deployment(), "preprod");
      expect(() => paymentKeyHashOf(lockAddress)).toThrow(/key-hash/);
    }
  });
});

describe("refund timing", () => {
  it("caps the lock deadline at the quote expiry and LOCK_TTL_MS", () => {
    const now = 1_765_399_000_000;
    expect(lockDeadline({ expiresAt: now + 60_000 }, now)).toBe(now + 60_000);
    expect(lockDeadline({ expiresAt: now + 3_600_000 }, now)).toBe(now + LOCK_TTL_MS);
    expect(earliestRefundAfter(deployment(), { expiresAt: now + 60_000 }, now)).toBe(
      now + 60_000 + 3_600_000,
    );
  });
});

describe.runIf(bundled)("buildLock argument checks", () => {
  const now = TERMS.expiresAt - 5 * 60_000;
  const ok = {
    terms: TERMS,
    feeLovelace: 2_000_000n,
    refundAfterMs: TERMS.expiresAt + 3_600_000,
    now,
  };

  it("needs a wallet", async () => {
    await expect(offlineContract(false).buildLock(ok)).rejects.toThrow(/no wallet/);
  });

  it("rejects invalid terms", async () => {
    await expect(
      offlineContract().buildLock({ ...ok, terms: { ...TERMS, nonce: "x" } }),
    ).rejects.toThrow(/nonce/);
  });

  it("rejects an expired quote with QUOTE_EXPIRED", async () => {
    const err = await offlineContract()
      .buildLock({ ...ok, now: TERMS.expiresAt })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KilnError);
    expect((err as KilnError).code).toBe("QUOTE_EXPIRED");
  });

  it("rejects a fee below the minimum", async () => {
    await expect(offlineContract().buildLock({ ...ok, feeLovelace: 1_499_999n })).rejects.toThrow(
      /below the minimum/,
    );
  });

  it("rejects refund times outside the window", async () => {
    await expect(
      offlineContract().buildLock({ ...ok, refundAfterMs: ok.refundAfterMs - 1 }),
    ).rejects.toThrow(/refundAfterMs/);
    await expect(
      offlineContract().buildLock({ ...ok, refundAfterMs: TERMS.expiresAt + 7 * 86_400_000 }),
    ).rejects.toThrow(/refundAfterMs/);
  });
});

describe.runIf(bundled)("isLock", () => {
  function utxo(overrides: Partial<UTxO["output"]> = {}): UTxO {
    const { policyId, lockAddress } = deriveKilnScripts(deployment(), "preprod");
    return {
      input: { txHash: "ee".repeat(32), outputIndex: 0 },
      output: {
        address: lockAddress,
        amount: [
          { unit: "lovelace", quantity: "250000000" },
          { unit: receiptUnit(policyId, DATUM.termsCommitment), quantity: "1" },
        ],
        plutusData: serializeData(lockDatumData(DATUM)),
        ...overrides,
      },
    };
  }

  it("accepts a lock with its receipt", () => {
    const contract = offlineContract();
    expect(contract.isLock(utxo())).toBe(true);
    expect(decodeLockDatum(utxo())).toEqual(DATUM);
  });

  it("rejects forged locks", () => {
    const contract = offlineContract();
    expect(contract.isLock(utxo({ amount: [{ unit: "lovelace", quantity: "250000000" }] }))).toBe(
      false,
    );
    expect(
      contract.isLock(
        utxo({
          plutusData: serializeData(lockDatumData({ ...DATUM, termsCommitment: "00".repeat(32) })),
        }),
      ),
    ).toBe(false);
    expect(contract.isLock(utxo({ plutusData: undefined }))).toBe(false);
    expect(contract.isLock(utxo({ address: TERMS.ownerAddress }))).toBe(false);
  });
});
