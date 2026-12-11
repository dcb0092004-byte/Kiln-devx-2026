import { describe, expect, it } from "vitest";

import {
  assertWithinLtv,
  dropToLiquidation,
  healthBand,
  healthFactor,
  liquidationPrice,
  maxBorrow,
  requiredCollateralAda,
} from "./risk";

describe("risk", () => {
  it("matches the dev plan's example: 1000 ADA at 0.40, borrowing 100 USD", () => {
    const liq = liquidationPrice(1000, 100);
    expect(liq).toBeCloseTo(0.1538, 4);
    expect(dropToLiquidation(0.4, liq)).toBeCloseTo(0.615, 3);
    expect(healthFactor(1000, 0.4, 100)).toBeCloseTo(2.6, 10);
    expect(maxBorrow(1000, 0.4)).toBeCloseTo(100, 10);
  });

  it("needs 1000 tADA for 100 USDC at 0.40 (L3), rounding up to whole ADA", () => {
    expect(requiredCollateralAda(100, 0.4)).toBe(1000);
    expect(requiredCollateralAda(25, 0.4)).toBe(250);
    expect(requiredCollateralAda(10, 0.3)).toBe(134); // 133.33 -> 134
  });

  it("rejects a borrow above maxBorrow", () => {
    expect(() => assertWithinLtv(1000, 0.4, 100)).not.toThrow();
    expect(() => assertWithinLtv(1000, 0.4, 100.01)).toThrow(/more collateral/);
  });

  it("rejects invalid parameters", () => {
    expect(() => liquidationPrice(0, 100)).toThrow(RangeError);
    expect(() => healthFactor(1000, -1, 100)).toThrow(RangeError);
    expect(() => maxBorrow(Number.NaN, 0.4)).toThrow(RangeError);
    expect(() => dropToLiquidation(0.4, 0)).toThrow(RangeError);
  });

  it("bands health factors", () => {
    expect(healthBand(1.1)).toBe("danger");
    expect(healthBand(1.6)).toBe("warning");
    expect(healthBand(2.6)).toBe("safe");
  });
});
