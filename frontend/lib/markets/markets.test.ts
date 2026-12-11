import { describe, expect, it } from "vitest";

import { rayToApr } from "./aave";
import { isSelectable, marketLabel } from "./fixtures";
import { collectMarkets } from "./index";
import { parseLiqwidMarkets } from "./liqwid";

// Shaped like a response from Liqwid's GraphQL API (the same fields; rates changed).
const LIQWID_SAMPLE_JSON = {
  data: {
    liqwid: {
      data: {
        markets: {
          results: [
            { id: "Ada", displayName: "ADA", borrowAPY: 0.0634703776, asset: { hexName: "" } },
            { id: "USDC", displayName: "wanUSDC", borrowAPY: 0.0812, asset: { hexName: "55534443" } },
            { id: "USDCx", displayName: "USDCx", borrowAPY: 0.1131, asset: { hexName: "5553444378" } },
            { id: "USDM", displayName: "USDM", borrowAPY: 0.2276203813, asset: { hexName: "0014df105553444d" } },
            { id: "SNEK2-USDCx", displayName: "SNEK-USDCx", borrowAPY: 0.04, asset: { hexName: "" } },
          ],
        },
      },
    },
  },
};

describe("markets", () => {
  it("parses Liqwid's stablecoin markets as mainnet references", () => {
    const markets = parseLiqwidMarkets(LIQWID_SAMPLE_JSON);
    expect(markets.map((m) => [m.id, m.asset, m.borrowApr])).toEqual([
      ["liqwid-usdcx", "USDCx", 0.1131],
      ["liqwid-usdm", "USDM", 0.2276203813],
      ["liqwid-usdc", "wanUSDC", 0.0812],
    ]);
    expect(markets.every((m) => m.dataSource === "mainnet-reference" && !isSelectable(m))).toBe(true);
  });

  it("rejects an unexpected Liqwid response", () => {
    expect(() => parseLiqwidMarkets({ errors: [{ message: "nope" }] })).toThrow(/Unexpected/);
    expect(() => parseLiqwidMarkets({ data: { liqwid: { data: { markets: { results: [] } } } } })).toThrow(/No stablecoin/);
  });

  it("converts Aave's ray rate to an APR", () => {
    expect(rayToApr(52_000_000_000_000_000_000_000_000n)).toBeCloseTo(0.052, 10);
  });

  it("falls back to sample rows when a source fails, keeping Aave selectable", async () => {
    const markets = await collectMarkets({
      aave: async () => {
        throw new Error("rpc down");
      },
      liqwid: async () => {
        throw new Error("api down");
      },
    });
    const aave = markets.find((m) => m.id === "aave-v3-sepolia-usdc")!;
    expect(marketLabel(aave)).toBe("sample");
    expect(isSelectable(aave)).toBe(true);
    expect(markets.filter((m) => marketLabel(m) === "soon").length).toBeGreaterThanOrEqual(2);
  });
});
