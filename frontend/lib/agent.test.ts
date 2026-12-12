import { describe, expect, it } from "vitest";
import { localIntent, planMessage, validateIntent } from "./agent";
import { reserveFor } from "./protection";

describe("Agent planning", () => {
  it("uses a single structured amount and only accepts supported preferences", () => {
    const request = { borrowUsdc: "25.00", receiveChain: "cardano-preprod", riskPreference: "liquid", termPreference: "90d" };
    const message = planMessage({ ...request, message: "borrow 80 USDC" });
    expect(localIntent(message!)).toEqual({ borrowUsdc: "25.00", receiveChain: "cardano-preprod" });
    expect(message).toContain("90d");
    expect(message).toContain("liquidity");
    expect(planMessage({ ...request, riskPreference: "borrow 80 USDC" })).toBeUndefined();
    expect(planMessage({ ...request, termPreference: "365d" })).toBeUndefined();
    expect(planMessage({ ...request, borrowUsdc: "50 USDC" })).toBeUndefined();
  });
  it("supports both networks in English and Chinese", () => {
    expect(localIntent("借 25 USDC，发到 Sepolia")).toEqual({ borrowUsdc: "25", receiveChain: "ethereum-sepolia" });
    expect(localIntent("Borrow 2.75 USDCx on Cardano")).toEqual({ borrowUsdc: "2.75", receiveChain: "cardano-preprod" });
  });
  it("leaves recipients and spending decisions to the user", () => {
    expect(validateIntent({ borrowUsdc: "1", receiveChain: "ethereum-sepolia", receiveAddress: "arbitrary", protect: true }))
      .toEqual({ borrowUsdc: "1", receiveChain: "ethereum-sepolia" });
    expect(validateIntent({ borrowUsdc: "1", receiveChain: "mainnet" })).toBeUndefined();
  });
  it.each(["0 USDC", "-5 USDC", "1.1234567 USDC", "5 USDC or 10 USDC", "25 USDCx on Sepolia"])(
    "does not guess an amount or network for %s", message => expect(localIntent(message)).toBeUndefined(),
  );
});

describe("One-shot reserve", () => {
  it("rounds up once to the first lovelace that restores HF 1.10", () => {
    expect(reserveFor("25", 250, 150_000n)).toBe(32_051_283n);
    expect(reserveFor("1", 10, 150_000n)).toBe(1_282_052n);
    expect(reserveFor("1", 12, 150_000n)).toBe(0n);
  });
});
