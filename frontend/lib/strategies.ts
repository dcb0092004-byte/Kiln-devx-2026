import { LOVELACE_PER_ADA as unit, RISK_PARAMS, fromBaseUnits, toBaseUnits, type SolverConfig } from "@kiln/shared";
import { profiles, validateProposal, type Intent, type Profile, type Proposal } from "./agent";
import { bundledDeployment } from "./deployment.generated";
import { feeLovelace, originationFee } from "./fees";
import { reserveFor, stressPriceMicro } from "./protection";
import { dropToLiquidation, healthFactor, liquidationPrice } from "./risk";
import { amountError } from "./validate";

export type Quote = {
  intent: Intent;
  proposal: Proposal;
  owner: string;
  /** No fictitious funding limit in a simulation. */
  balance: string | null;
  fee: string;
  price: number;
  selected?: Profile;
};

const ceil = (n: bigint, d: bigint) => (n + d - 1n) / d;
const ltvPercent = BigInt(Math.round(RISK_PARAMS.maxLtv * 100));
const minimumLock = (debt: bigint, price: bigint) => ceil(debt * 100n, price * ltvPercent);
const supportedDebt = (lock: bigint, price: bigint) => lock * price * ltvPercent / 100n;

export function orderFee(amount: string, config: SolverConfig) {
  return feeLovelace(originationFee(Number(amount), config), config.adaUsdPrice,
    BigInt(bundledDeployment?.minFeeLovelace ?? 0));
}

// Conservative output floor for a reserve datum. The builder checks the ledger minimum.
const minimumReserve = 1_200_000n;

function planningPrice(config: SolverConfig) {
  const price = config.adaUsdPrice;
  if (!Number.isFinite(price) || price <= 0 || config.maxLtv !== RISK_PARAMS.maxLtv ||
      config.liquidationThreshold !== RISK_PARAMS.liquidationThreshold || !config.simulatedPrice) return;
  const micro = BigInt(Math.round(price * 1e6));
  if (Number(micro) / 1e6 === price) return micro;
}

function split(amount: string, lock: bigint, debt: bigint) {
  // A simulated HF of 0.975 at a 65% threshold, rounded down to micro USD.
  const stress = stressPriceMicro(debt, lock);
  if (!stress) return;
  const collateral = Number(lock);
  const reserve = reserveFor(amount, collateral, stress);
  return { collateral, reserve, stress, required: lock * unit + reserve };
}

export function minimumSplit(amount: string, config: SolverConfig) {
  const price = planningPrice(config);
  if (!price || amountError(amount, config.maxBorrowUsdc)) return;
  const debt = BigInt(toBaseUnits(amount));
  return split(amount, minimumLock(debt, price), debt);
}

export function protectedMax(balance: bigint, config: SolverConfig) {
  const price = planningPrice(config);
  if (!price || balance <= 0n) return;
  // Estimate before network fees. Search whole-ADA lock boundaries with
  // the order's actual fee, then verify the rounded reserve.
  const cap = BigInt(toBaseUnits(String(config.maxBorrowUsdc)));
  let low = 0n;
  let high = minimumLock(cap, price);
  while (low < high) {
    const lock = (low + high + 1n) / 2n;
    const upper = supportedDebt(lock, price);
    const amount = fromBaseUnits(upper > cap ? cap : upper);
    const cost = minimumSplit(amount, config);
    if (cost && cost.required + orderFee(amount, config) < balance) low = lock;
    else high = lock - 1n;
  }
  const upper = supportedDebt(low, price);
  const amount = fromBaseUnits(upper > cap ? cap : upper);
  const plan = minimumSplit(amount, config);
  if (plan && plan.collateral >= 2 && plan.reserve >= minimumReserve) return amount;
}

// Whole tADA on the existing Terms path. Size each reserve just below that
// option's liquidation point, so larger locks do not get a zero reserve.
export function strategies(quote: Quote, config: SolverConfig) {
  const { intent, price, balance } = quote;
  const proposal = validateProposal(quote.proposal);
  if (!intent || typeof intent.borrowUsdc !== "string" || amountError(intent.borrowUsdc, config.maxBorrowUsdc) ||
      !proposal || (balance !== null && !/^\d{1,17}$/.test(balance)) || price !== config.adaUsdPrice) return [];
  const debt = BigInt(toBaseUnits(intent.borrowUsdc));
  const available = balance === null ? undefined : BigInt(balance);
  const priceMicro = planningPrice(config);
  if (!priceMicro) return [];
  const fee = orderFee(intent.borrowUsdc, config);
  if (quote.fee !== String(fee)) return [];
  const minimum = minimumLock(debt, priceMicro);
  const options: Strategy[] = [];
  for (const id of profiles) {
    const buffer = proposal.buffers[id];
    const lock = ceil(minimum * BigInt(100 + buffer), 100n);
    if (lock < 2n || options.some(option => option.collateral === Number(lock))) continue;
    const plan = split(intent.borrowUsdc, lock, debt);
    if (!plan || plan.reserve < minimumReserve || (available !== undefined && plan.required + fee >= available)) continue;
    const { collateral, stress, reserve } = plan;
    const remainder = available === undefined ? undefined : available - plan.required - fee;
    const borrow = Number(intent.borrowUsdc);
    const liquidation = liquidationPrice(collateral, borrow);
    options.push({ id, collateral, reserve, remainder, fee, total: plan.required + fee, stressPrice: Number(stress) / 1e6,
      hf: healthFactor(collateral, price, borrow), liquidation, drop: dropToLiquidation(price, liquidation) });
  }
  return options;
}

export type Strategy = {
  id: Profile; collateral: number; reserve: bigint; remainder?: bigint; total: bigint; fee: bigint;
  stressPrice: number; hf: number; liquidation: number; drop: number;
};

export function chosen(quote: Quote | undefined, config: SolverConfig, amount: string, owner?: string) {
  if (!quote?.selected || quote.owner !== owner || quote.intent?.borrowUsdc !== amount) return;
  return strategies(quote, config).find(option => option.id === quote.selected);
}
