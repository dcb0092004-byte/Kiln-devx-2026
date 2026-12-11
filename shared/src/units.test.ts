import { describe, expect, it } from "vitest";

import { explorerTxUrl, fromBaseUnits, toBaseUnits, USDCX_PREPROD_POLICY_ID } from "./index.js";

describe("toBaseUnits / fromBaseUnits", () => {
  it("converts without floating point error", () => {
    expect(toBaseUnits("25")).toBe("25000000");
    expect(toBaseUnits("25.5")).toBe("25500000");
    expect(toBaseUnits("0.000001")).toBe("1");
    expect(toBaseUnits("0.1")).toBe("100000");
    expect(toBaseUnits("100000")).toBe("100000000000");
    expect(fromBaseUnits("25500000")).toBe("25.5");
    expect(fromBaseUnits(1n)).toBe("0.000001");
    expect(fromBaseUnits("100000000000")).toBe("100000");
  });

  it("round-trips", () => {
    for (const s of ["0", "1", "0.1", "12.345678", "999999.999999"]) {
      expect(fromBaseUnits(toBaseUnits(s))).toBe(s);
    }
  });

  it("rejects malformed input", () => {
    expect(() => toBaseUnits("1.2345678")).toThrow(/decimal places/);
    expect(() => toBaseUnits("-1")).toThrow();
    expect(() => toBaseUnits("1e3")).toThrow();
    expect(() => toBaseUnits("01")).toThrow();
  });
});

describe("constants", () => {
  it("builds explorer links for both chains", () => {
    expect(explorerTxUrl("cardano-preprod", "ab".repeat(32))).toBe(
      `https://preprod.cardanoscan.io/transaction/${"ab".repeat(32)}`,
    );
    expect(explorerTxUrl("ethereum-sepolia", "cd".repeat(32))).toBe(
      `https://sepolia.etherscan.io/tx/0x${"cd".repeat(32)}`,
    );
    expect(explorerTxUrl("ethereum-sepolia", `0x${"cd".repeat(32)}`)).toBe(
      `https://sepolia.etherscan.io/tx/0x${"cd".repeat(32)}`,
    );
  });

  it("splits the USDCx unit into its policy id", () => {
    expect(USDCX_PREPROD_POLICY_ID).toMatch(/^[0-9a-f]{56}$/);
    expect(Buffer.from("USDCx").toString("hex")).toBe("5553444378");
  });
});
