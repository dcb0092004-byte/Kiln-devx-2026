import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  canonicalTermsJson,
  KilnError,
  newNonce,
  parseTerms,
  termsCommitment,
  TERMS_KEYS,
  type Terms,
} from "./index.js";

type Vector = { description: string; terms: Terms; canonicalJson: string; commitment: string };

const here = dirname(fileURLToPath(import.meta.url));
const { vectors } = JSON.parse(
  readFileSync(resolve(here, "..", "test-vectors.json"), "utf-8"),
) as { vectors: Vector[] };

const base = vectors[0]!.terms;

describe("termsCommitment", () => {
  it("has three test vectors", () => {
    expect(vectors).toHaveLength(3);
  });

  it.each(vectors.map((v) => [v.description, v] as const))(
    "matches the independently generated vector: %s",
    (_description, v) => {
      expect(canonicalTermsJson(v.terms)).toBe(v.canonicalJson);
      expect(termsCommitment(v.terms)).toBe(v.commitment);
    },
  );

  it("does not depend on key order", () => {
    const reversed = Object.fromEntries(Object.entries(base).reverse()) as unknown as Terms;
    expect(Object.keys(reversed)[0]).not.toBe(Object.keys(base)[0]);
    expect(termsCommitment(reversed)).toBe(termsCommitment(base));
  });

  it("changes when any single field changes", () => {
    const original = termsCommitment(base);
    const changed: Record<(typeof TERMS_KEYS)[number], Terms> = {
      borrowAmount: { ...base, borrowAmount: "25000001" },
      borrowAsset: base, // only one legal value; covered by parseTerms below
      collateralLovelace: { ...base, collateralLovelace: "250000001" },
      expiresAt: { ...base, expiresAt: base.expiresAt + 1 },
      marketId: { ...base, marketId: "aave-v3-sepolia-usdc-2" },
      nonce: { ...base, nonce: "00112233445566778899aabbccddeef0" },
      ownerAddress: { ...base, ownerAddress: vectors[2]!.terms.ownerAddress },
      receiveAddress: { ...base, receiveAddress: vectors[2]!.terms.receiveAddress },
      receiveAsset: {
        ...base,
        receiveChain: "ethereum-sepolia",
        receiveAsset: "USDC",
        receiveAddress: vectors[1]!.terms.receiveAddress,
      },
      receiveChain: {
        ...base,
        receiveChain: "ethereum-sepolia",
        receiveAsset: "USDC",
        receiveAddress: vectors[1]!.terms.receiveAddress,
      },
      version: base, // only one legal value
    };
    for (const [key, terms] of Object.entries(changed)) {
      if (key === "borrowAsset" || key === "version") continue;
      expect(termsCommitment(terms), key).not.toBe(original);
    }
  });

  it("outputs 64 lowercase hex chars", () => {
    for (const v of vectors) expect(termsCommitment(v.terms)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("parseTerms", () => {
  const rejects = (value: unknown, pattern: RegExp) => {
    let caught: unknown;
    try {
      parseTerms(value);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(KilnError);
    expect((caught as KilnError).code).toBe("INVALID_REQUEST");
    expect((caught as KilnError).message).toMatch(pattern);
  };

  it("accepts every vector", () => {
    for (const v of vectors) expect(parseTerms(v.terms)).toEqual(v.terms);
  });

  it("rejects missing and unknown fields", () => {
    const { nonce: _nonce, ...withoutNonce } = base;
    rejects(withoutNonce, /missing field\(s\) nonce/);
    rejects({ ...base, extra: 1 }, /unknown field\(s\) extra/);
    rejects(null, /not an object/);
  });

  it("rejects bad amounts, pairings and addresses", () => {
    rejects({ ...base, borrowAmount: "25.5" }, /borrowAmount/);
    rejects({ ...base, borrowAmount: 25000000 }, /borrowAmount/);
    rejects({ ...base, collateralLovelace: "0" }, /collateralLovelace/);
    rejects({ ...base, receiveAsset: "USDC" }, /receiveAsset must be USDCx/);
    rejects({ ...base, receiveAddress: "0x8ba1f109551bD432803012645Ac136ddd64DBA72" }, /receiveAddress/);
    rejects({ ...base, ownerAddress: "addr1qxyz" }, /ownerAddress/);
    rejects({ ...base, nonce: "ABCDEF" }, /nonce/);
    rejects({ ...base, expiresAt: 1.5 }, /expiresAt/);
    rejects({ ...base, version: 2 }, /version/);
  });
});

describe("newNonce", () => {
  it("returns 16 random bytes as lowercase hex", () => {
    const a = newNonce();
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(newNonce()).not.toBe(a);
  });
});
