import type { WalletPlan } from "./plan";

const unit = 1_000_000n;
const liquidationThreshold = 650_000n;
const targetHealth = 1_100_000n;
const minimumWalletBalance = 2_000_000n;

export function protectionPlan(plan: WalletPlan, usdPrice = 150_000n) {
  if (usdPrice <= 0n) throw new Error("The simulated price must be positive.");
  const borrow = BigInt(plan.borrowAmount);
  const collateral = BigInt(plan.collateralLovelace);
  const reserve = BigInt(plan.walletAfter);
  const value = usdPrice * liquidationThreshold;
  const health = (amount: bigint) => amount * value / (borrow * unit);
  const before = health(collateral);
  if (before >= unit) throw new Error("The liquidation threshold has not been reached.");
  const required = (targetHealth * borrow * unit + value - 1n) / value;
  const topUp = required - collateral;
  const remaining = reserve - topUp;
  if (remaining < minimumWalletBalance) throw new Error("The reserve cannot cover the top-up and keep the wallet funded.");
  return {
    simulatedPrice: usdPrice.toString(),
    healthBefore: before.toString(),
    healthAfter: health(required).toString(),
    collateralAfter: required.toString(),
    topUpLovelace: topUp.toString(),
    reserveAfter: remaining.toString(),
  };
}
