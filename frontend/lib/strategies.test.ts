import { describe, expect, it } from "vitest";
import { validateProposal } from "./agent";
import { chosen, minimumSplit, protectedMax, strategies, type Quote } from "./strategies";
import { RISK_PARAMS, type SolverConfig } from "@kiln/shared";

const quote: Quote = {
  owner: "owner", fee: "1500000", balance: "32000000", price: 0.4,
  intent: { borrowUsdc: "2", receiveChain: "ethereum-sepolia" },
  proposal: { buffers: { liquid: 0, balanced: 6, cautious: 15 }, recommended: "balanced" },
};
const config: SolverConfig = { ...RISK_PARAMS, adaUsdPrice: 0.4, simulatedPrice: true, maxBorrowUsdc: 100 };

describe("User-funded strategy planning", () => {
  it("estimates the wallet maximum with the origination fee and no Smart Wallet floor", () => {
    const funds = 350_000_000n;
    const plans = (borrowUsdc: string) => strategies({
      ...quote, balance: String(funds), intent: { ...quote.intent, borrowUsdc },
    }, config);
    expect(minimumSplit("50", config)).toMatchObject({ collateral: 500, reserve: 64_102_565n, required: 564_102_565n });
    expect(protectedMax(funds, config)).toBe("30.8");
    expect(plans("30.8").map(p => p.id)).toEqual(["liquid"]);
    expect(plans("30.800001")).toEqual([]);
    expect(plans("25")).toHaveLength(3);
  });
  it("respects the fee, price precision, and per-order cap", () => {
    expect(protectedMax(2_000_000n, config)).toBeUndefined();
    expect(protectedMax(12_000_000n, config)).toBeUndefined();
    expect(protectedMax(32_000_000n, config)).toBe("2.7");
    expect(protectedMax(2_000_000_000n, config)).toBe("100");
    expect(protectedMax(350_000_000n, { ...config, adaUsdPrice: 0.4000001 })).toBeUndefined();
    expect(protectedMax(350_000_000n, { ...config, adaUsdPrice: 0.2 })).toBe("15.35");
  });
  it("plans from the request, never inventing a balance in a simulation", () => {
    const request = { ...quote, intent: { ...quote.intent, borrowUsdc: "50" }, balance: null };
    const plans = strategies(request, config);
    expect(plans.map(p => p.collateral)).toEqual([500, 530, 575]);
    expect(plans[0]).toMatchObject({ reserve: 64_102_565n, total: 565_602_565n, remainder: undefined });
    expect(strategies({ ...request, balance: "350000000" }, config)).toEqual([]);
    expect(strategies({ ...request, balance: "570000000" }, config)).toHaveLength(1);
    expect(strategies({ ...request, fee: "0" }, config)).toEqual([]);
  });

  it("recomputes the split from validated buffers, ignoring spending instructions", () => {
    const untrusted = { ...quote.proposal, amount: "42", address: "elsewhere", reserve: 0, selected: "liquid" };
    expect(validateProposal(untrusted)).toEqual(quote.proposal);
    expect(strategies(quote, config).map(p => [p.id, p.collateral, p.reserve, p.remainder])).toEqual([
      ["liquid", 20, 2564103n, 7935897n], ["balanced", 22, 2820629n, 5679371n], ["cautious", 23, 2948874n, 4551126n],
    ]);
  });
  it("does not auto-select a recommendation or reuse a stale choice", () => {
    expect(chosen(quote, config, "2", "owner")).toBeUndefined();
    const selected = { ...quote, selected: "balanced" as const };
    expect(chosen(selected, config, "2", "owner")?.collateral).toBe(22);
    expect(chosen(selected, config, "3", "owner")).toBeUndefined();
    expect(chosen(selected, config, "2", "other")).toBeUndefined();
    expect(chosen(selected, { ...config, adaUsdPrice: 0.41 }, "2", "owner")).toBeUndefined();
  });
  it.each([0, 3, 9, 5.5, "6", null, Infinity])("rejects invalid balanced buffer %s", balanced => {
    expect(validateProposal({ ...quote.proposal, buffers: { ...quote.proposal.buffers, balanced } })).toBeUndefined();
  });
  it("excludes unaffordable and duplicate options", () => {
    expect(strategies({ ...quote, balance: "24600000" }, config).map(p => p.id)).toEqual(["liquid"]);
    expect(strategies({ ...quote, balance: "24000000" }, config)).toEqual([]);
    expect(strategies({ ...quote, intent: { ...quote.intent, borrowUsdc: "101" } }, config)).toEqual([]);
    expect(validateProposal({ ...quote.proposal, recommended: "automatic" })).toBeUndefined();
  });
  it("meets the LTV cap, triggers below one, and reaches 1.10 with the smallest integer reserve", () => {
    for (const borrowUsdc of ["1", "2", "2.000001", "25", "99.999999"]) {
      const plans = strategies({ ...quote, balance: "2000000000", intent: { ...quote.intent, borrowUsdc } }, config);
      expect(plans.length).toBeGreaterThan(0);
      const debt = BigInt(Math.round(Number(borrowUsdc) * 1e6));
      for (const p of plans) {
        const lock = BigInt(p.collateral) * 1000000n;
        const value = BigInt(Math.round(p.stressPrice * 1e6)) * 65n;
        expect(lock * 400000n).toBeGreaterThanOrEqual(debt * 4000000n);
        expect(lock * value).toBeLessThan(debt * 100000000n);
        expect((lock + p.reserve) * value).toBeGreaterThanOrEqual(debt * 110000000n);
        expect((lock + p.reserve - 1n) * value).toBeLessThan(debt * 110000000n);
        expect(lock + p.reserve + p.fee + p.remainder!).toBe(2000000000n);
      }
    }
  });
});
