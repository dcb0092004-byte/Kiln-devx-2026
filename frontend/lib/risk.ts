import { RISK_PARAMS } from "@kiln/shared";

// Risk formulas (dev plan L5, spec 3.3). Pure functions, no React.
// Amounts are in ADA and USD; prices in USD per ADA.

const { liquidationThreshold: THRESHOLD, maxLtv: MAX_LTV } = RISK_PARAMS;

function positive(name: string, value: number): void {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be a positive number`);
}

/** The ADA price at which the position can be liquidated. */
export function liquidationPrice(collateralAda: number, borrowUsd: number, threshold: number = THRESHOLD): number {
  positive("collateralAda", collateralAda);
  positive("borrowUsd", borrowUsd);
  positive("threshold", threshold);
  return borrowUsd / (collateralAda * threshold);
}

/** How far the price may fall before liquidation, as a fraction (0.615 = 61.5%). */
export function dropToLiquidation(price: number, liqPrice: number): number {
  positive("price", price);
  positive("liqPrice", liqPrice);
  return 1 - liqPrice / price;
}

/** Collateral value x threshold / borrowed value; below 1 the position can be liquidated. */
export function healthFactor(
  collateralAda: number,
  price: number,
  borrowUsd: number,
  threshold: number = THRESHOLD,
): number {
  positive("collateralAda", collateralAda);
  positive("price", price);
  positive("borrowUsd", borrowUsd);
  return (collateralAda * price * threshold) / borrowUsd;
}

/** The most USD that collateral supports at the maximum LTV. */
export function maxBorrow(collateralAda: number, price: number, ltv: number = MAX_LTV): number {
  positive("collateralAda", collateralAda);
  positive("price", price);
  positive("ltv", ltv);
  return collateralAda * price * ltv;
}

/** The tADA to lock for a borrow, rounded up to whole ADA (100 USDC at 0.40 -> 1000). */
export function requiredCollateralAda(borrowUsd: number, price: number, ltv: number = MAX_LTV): number {
  positive("borrowUsd", borrowUsd);
  positive("price", price);
  positive("ltv", ltv);
  // Round away float noise first (100 / 0.4 / 0.25 may come out as 1000.0000000000001).
  return Math.ceil(Number((borrowUsd / price / ltv).toFixed(6)));
}

/** Throws when the borrow is above what the collateral supports. */
export function assertWithinLtv(collateralAda: number, price: number, borrowUsd: number, ltv: number = MAX_LTV): void {
  const max = maxBorrow(collateralAda, price, ltv);
  if (borrowUsd > max + 1e-9) {
    throw new RangeError(`Borrowing ${borrowUsd} USD needs more collateral: at most ${max.toFixed(2)} USD`);
  }
}

/** A colour band for a health factor: below 1.2 danger, below 2 warning. */
export function healthBand(hf: number): "danger" | "warning" | "safe" {
  if (hf < 1.2) return "danger";
  if (hf < 2) return "warning";
  return "safe";
}
