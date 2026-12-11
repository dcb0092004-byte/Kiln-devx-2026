import { blake2b } from "@noble/hashes/blake2.js";
import { bytesToHex, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";

import { KilnError } from "./errors.js";
import type { ReceiveAsset, ReceiveChain, Terms } from "./types.js";

// The terms commitment: a 32-byte hash of the terms, written into the lock
// datum (terms_commitment) and used as the receipt token's asset name.
//
// Algorithm (fixed; test-vectors.json pins it):
//   1. sort the Terms keys alphabetically (Terms is flat: no nested objects)
//   2. JSON.stringify with no whitespace
//   3. UTF-8 encode, BLAKE2b with a 32-byte output
//   4. lowercase hex (64 chars)

/** Terms' keys in canonical (alphabetical) order. */
export const TERMS_KEYS = [
  "borrowAmount",
  "borrowAsset",
  "collateralLovelace",
  "expiresAt",
  "marketId",
  "nonce",
  "ownerAddress",
  "receiveAddress",
  "receiveAsset",
  "receiveChain",
  "version",
] as const satisfies readonly (keyof Terms)[];

/** Which asset each receive chain delivers. */
export const RECEIVE_ASSET_FOR: Record<ReceiveChain, ReceiveAsset> = {
  "cardano-preprod": "USDCx",
  "ethereum-sepolia": "USDC",
};

const BECH32_TESTNET_ADDRESS = /^addr_test1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{50,}$/;
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const POSITIVE_INTEGER = /^[1-9][0-9]*$/;
const HEX_16_BYTES = /^[0-9a-f]{32}$/;

export function isCardanoTestnetAddress(value: string): boolean {
  return BECH32_TESTNET_ADDRESS.test(value);
}

export function isEvmAddress(value: string): boolean {
  return EVM_ADDRESS.test(value);
}

/**
 * Check that `value` is well-formed Terms and return it typed. Throws a
 * KilnError with code INVALID_REQUEST naming the first problem. The Solver runs
 * this on every POST /orders body; termsCommitment runs it too.
 */
export function parseTerms(value: unknown): Terms {
  const fail = (message: string): never => {
    throw new KilnError("INVALID_REQUEST", `Invalid terms: ${message}`);
  };
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail("not an object");
  const t = value as Record<string, unknown>;

  const keys = Object.keys(t).sort();
  const unknown = keys.filter((k) => !(TERMS_KEYS as readonly string[]).includes(k));
  if (unknown.length > 0) fail(`unknown field(s) ${unknown.join(", ")}`);
  const missing = TERMS_KEYS.filter((k) => !(k in t));
  if (missing.length > 0) fail(`missing field(s) ${missing.join(", ")}`);

  if (t.version !== 1) fail("version must be 1");
  if (typeof t.marketId !== "string" || t.marketId.length === 0) fail("marketId must be a non-empty string");
  if (t.borrowAsset !== "USDC") fail('borrowAsset must be "USDC"');
  for (const k of ["borrowAmount", "collateralLovelace"] as const) {
    if (typeof t[k] !== "string" || !POSITIVE_INTEGER.test(t[k] as string)) {
      fail(`${k} must be a positive integer string`);
    }
  }
  const chain = t.receiveChain;
  if (chain !== "cardano-preprod" && chain !== "ethereum-sepolia") {
    fail('receiveChain must be "cardano-preprod" or "ethereum-sepolia"');
  }
  if (t.receiveAsset !== RECEIVE_ASSET_FOR[chain as ReceiveChain]) {
    fail(`receiveAsset must be ${RECEIVE_ASSET_FOR[chain as ReceiveChain]} for ${chain}`);
  }
  if (typeof t.receiveAddress !== "string") fail("receiveAddress must be a string");
  const receiveOk =
    chain === "cardano-preprod"
      ? isCardanoTestnetAddress(t.receiveAddress as string)
      : isEvmAddress(t.receiveAddress as string);
  if (!receiveOk) fail(`receiveAddress is not a valid ${chain} address`);
  if (typeof t.ownerAddress !== "string" || !isCardanoTestnetAddress(t.ownerAddress)) {
    fail("ownerAddress must be a Cardano testnet address (addr_test1...)");
  }
  if (typeof t.expiresAt !== "number" || !Number.isSafeInteger(t.expiresAt) || t.expiresAt <= 0) {
    fail("expiresAt must be a positive integer (POSIX ms)");
  }
  if (typeof t.nonce !== "string" || !HEX_16_BYTES.test(t.nonce)) {
    fail("nonce must be 16 bytes of lowercase hex");
  }
  return t as unknown as Terms;
}

/** The canonical JSON the commitment hashes: sorted keys, no whitespace. */
export function canonicalTermsJson(terms: Terms): string {
  const checked = parseTerms(terms);
  const ordered: Record<string, unknown> = {};
  for (const key of TERMS_KEYS) ordered[key] = checked[key];
  return JSON.stringify(ordered);
}

/** The 32-byte terms commitment as 64 lowercase hex chars. */
export function termsCommitment(terms: Terms): string {
  return bytesToHex(blake2b(utf8ToBytes(canonicalTermsJson(terms)), { dkLen: 32 }));
}

/** A fresh 16-byte nonce as 32 lowercase hex chars. */
export function newNonce(): string {
  return bytesToHex(randomBytes(16));
}
