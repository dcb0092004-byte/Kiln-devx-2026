export type ReceiveChain = "ethereum-sepolia" | "cardano-preprod";
export type BorrowIntent = { borrowUsdc: string; receiveChain: ReceiveChain };

export const previewBalance = "300000000";
export const previewRules = {
  adaUsdPrice: "0.40", maxLtv: "0.25", maxBorrowUsdc: "100",
  originationFeeRate: "0.0015", minFeeUsd: "0.60", maxFeeUsd: "60",
};

const base = 1_000_000n;
const roundedUp = (value: bigint, divisor: bigint) => (value + divisor - 1n) / divisor;

function units(value: string) {
  if (!/^\d+(?:\.\d{1,6})?$/.test(value)) throw new Error("Use a decimal amount with at most six fractional digits.");
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * base + BigInt(fraction.padEnd(6, "0"));
}

export function formatAda(value: string) {
  const n = BigInt(value);
  const fractional = (n % base).toString().padStart(6, "0").replace(/0+$/, "");
  return (n / base).toString() + (fractional ? "." + fractional : "");
}

export function planWallet(intent: BorrowIntent, rules: typeof previewRules, walletLovelace: string) {
  const borrow = units(intent.borrowUsdc);
  const available = BigInt(walletLovelace);
  const price = units(rules.adaUsdPrice);
  const ltv = units(rules.maxLtv);
  if (borrow <= 0n || borrow > units(rules.maxBorrowUsdc)) throw new Error("Enter an amount within the borrow limit.");
  if (price <= 0n || ltv <= 0n) throw new Error("Pricing is unavailable.");
  const collateral = roundedUp(borrow * base * base, price * ltv);
  const walletAfter = available - collateral;
  if (walletAfter <= 0n) throw new Error("The Smart Wallet needs enough ADA for the lock and its continuation output.");
  const feeFloor = units(rules.minFeeUsd);
  const feeCap = units(rules.maxFeeUsd);
  const feeAtRate = roundedUp(borrow * units(rules.originationFeeRate), base);
  const feeUsd = feeAtRate < feeFloor ? feeFloor : feeAtRate > feeCap ? feeCap : feeAtRate;
  return {
    version: 1 as const,
    borrowAmount: borrow.toString(),
    receiveChain: intent.receiveChain,
    receiveAsset: intent.receiveChain === "cardano-preprod" ? "USDCx" as const : "USDC" as const,
    walletBalance: available.toString(),
    collateralLovelace: collateral.toString(),
    walletAfter: walletAfter.toString(),
    feeLovelace: roundedUp(feeUsd * base, price).toString(),
  };
}

export type WalletPlan = ReturnType<typeof planWallet>;
