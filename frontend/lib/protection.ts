import { LOVELACE_PER_ADA, RISK_PARAMS, stressPriceForLock, toBaseUnits } from "@kiln/shared";

// Explicit, auditable testnet risk policy in thousandths of a health factor.
// Neither the model nor its caller can lower the target or change the trigger.
const targetHF = 1100n;
const threshold = BigInt(Math.round(RISK_PARAMS.liquidationThreshold * 1000));

export function stressPriceMicro(debt: bigint, lockAda: bigint) {
  return stressPriceForLock(debt, lockAda * LOVELACE_PER_ADA);
}
export function reserveFor(amount: string, collateralAda: number, stressMicro: bigint) {
  const denominator = stressMicro * threshold;
  const required = (BigInt(toBaseUnits(amount)) * targetHF * LOVELACE_PER_ADA + denominator - 1n) / denominator;
  const delta = required - BigInt(collateralAda) * LOVELACE_PER_ADA;
  return delta > 0n ? delta : 0n;
}
