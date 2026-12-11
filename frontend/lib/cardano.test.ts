import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { bech32 } from "@scure/base";
import { describe, expect, it } from "vitest";

import { addressToBech32, lovelaceFromCborValue, shortAddress } from "./cardano";

const vectors = JSON.parse(readFileSync(resolve(__dirname, "../../shared/test-vectors.json"), "utf-8")).vectors;
const ADDR: string = vectors[0].terms.receiveAddress;

describe("cardano helpers", () => {
  it("turns a wallet's hex address into bech32", () => {
    const hex = Buffer.from(bech32.fromWords(bech32.decode(ADDR as `${string}1${string}`, 1000).words)).toString("hex");
    expect(addressToBech32(hex)).toBe(ADDR);
    expect(addressToBech32(ADDR)).toBe(ADDR);
  });

  it("reads lovelace from CIP-30 balance CBOR", () => {
    expect(lovelaceFromCborValue("1a3b9aca00")).toBe(1_000_000_000n); // 1000 ADA
    expect(lovelaceFromCborValue("821a3b9aca00a0")).toBe(1_000_000_000n); // [coin, {}]
    expect(lovelaceFromCborValue("17")).toBe(23n);
    expect(lovelaceFromCborValue("1b000000e8d4a51000")).toBe(1_000_000_000_000n);
  });

  it("shortens addresses for display", () => {
    expect(shortAddress(ADDR)).toBe(`${ADDR.slice(0, 10)}…${ADDR.slice(-8)}`);
    expect(shortAddress("0x1234")).toBe("0x1234");
  });
});
