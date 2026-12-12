import { describe, expect, it } from "vitest";

import { feeLovelace, formatPercent, originationFee, userApr } from "./fees";

describe("fees", () => {
  it("clamps the 0.15% origination fee between 0.60 and 60 USD", () => {
    expect(originationFee(400)).toBe(0.6);
    expect(originationFee(100)).toBe(0.6);
    expect(originationFee(10_000)).toBe(15);
    expect(originationFee(100_000)).toBe(60);
  });

  it("adds the 2% spread to the market APR", () => {
    expect(userApr(0.052)).toBeCloseTo(0.072, 10);
    expect(formatPercent(userApr(0.052))).toBe("7.20%");
  });

  it("converts a USD fee to lovelace, at least the protocol minimum", () => {
    expect(feeLovelace(0.6, 0.4)).toBe(1_500_000n);
    expect(feeLovelace(15, 0.4)).toBe(37_500_000n);
    expect(feeLovelace(0.6, 0.4, 2_000_000n)).toBe(2_000_000n);
  });

  it("rejects bad input", () => {
    expect(() => originationFee(0)).toThrow(RangeError);
    expect(() => feeLovelace(1, 0)).toThrow(RangeError);
  });
});
