import { RISK_PARAMS, type SolverConfig } from "@kiln/shared";

// Fees (dev plan L6, spec 3.3).

type FeeSchedule = Pick<SolverConfig, "originationFeeRate" | "minFeeUsd" | "maxFeeUsd">;

/** 0.15% of the borrow, at least 0.60 and at most 60 USD. */
export function originationFee(borrowUsd: number, schedule: FeeSchedule = RISK_PARAMS): number {
  const { originationFeeRate, minFeeUsd, maxFeeUsd } = schedule;
  if (!Number.isFinite(borrowUsd) || borrowUsd <= 0) throw new RangeError("borrowUsd must be a positive number");
  const fee = borrowUsd * originationFeeRate;
  return Math.min(maxFeeUsd, Math.max(minFeeUsd, Number(fee.toFixed(6))));
}

/** The APR the user pays: the market's plus Kiln's spread (0.052 + 0.02 = 0.072). */
export function userApr(marketApr: number, spread: number = RISK_PARAMS.spreadApr): number {
  return marketApr + spread;
}

/** A USD fee as lovelace at a price, rounded up, and never below the protocol's minimum. */
export function feeLovelace(feeUsd: number, adaUsdPrice: number, minLovelace = 0n): bigint {
  if (!(adaUsdPrice > 0)) throw new RangeError("adaUsdPrice must be positive");
  const lovelace = BigInt(Math.ceil(Number(((feeUsd / adaUsdPrice) * 1_000_000).toFixed(3))));
  return lovelace > minLovelace ? lovelace : minLovelace;
}

export function formatUsd(value: number): string {
  return value.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 6 });
}

export function formatPercent(fraction: number, digits = 2): string {
  return `${(fraction * 100).toFixed(digits)}%`;
}

export function formatAda(ada: number, digits = 2): string {
  return `${ada.toLocaleString("en-US", { maximumFractionDigits: digits })} tADA`;
}
