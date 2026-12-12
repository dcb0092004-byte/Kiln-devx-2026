import { LOVELACE_PER_ADA, RISK_PARAMS } from "./constants.js";

// Same floor-to-micro-USD stress point for strategy planning, preview and execution.
export function stressPriceForLock(debtMicro: bigint, collateralLovelace: bigint) {
  const threshold = BigInt(Math.round(RISK_PARAMS.liquidationThreshold * 1000));
  return debtMicro * 975n * LOVELACE_PER_ADA / (collateralLovelace * threshold);
}
