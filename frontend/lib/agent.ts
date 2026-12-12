import type { ReceiveChain } from "@kiln/shared";
import { amountError } from "./validate";

export type Intent = { borrowUsdc: string; receiveChain: ReceiveChain };

export function validateIntent(value: unknown): Intent | undefined {
  if (!value || typeof value !== "object") return;
  const { borrowUsdc, receiveChain } = value as Partial<Intent>;
  if (typeof borrowUsdc !== "string" || amountError(borrowUsdc, 1_000_000)) return;
  if (receiveChain !== "ethereum-sepolia" && receiveChain !== "cardano-preprod") return;
  return { borrowUsdc: borrowUsdc.trim(), receiveChain };
}

export function localIntent(message: string) {
  const amounts = [...message.matchAll(/(?:^|[^\d.,+-])(\d+(?:\.\d+)?)\s*USDCx?\b/gi)];
  const cardano = /cardano|preprod|usdcx/i.test(message);
  if (amounts.length !== 1 || (cardano && /sepolia/i.test(message))) return;
  return validateIntent({ borrowUsdc: amounts[0][1], receiveChain: cardano ? "cardano-preprod" : "ethereum-sepolia" });
}

export const profiles = ["liquid", "balanced", "cautious"] as const;
export type Profile = typeof profiles[number];
export type Proposal = { buffers: Record<Profile, number>; recommended: Profile };

// Product safety bounds, shared by prompt and response validation. Only the
// least-capital option uses the protocol minimum by definition.
export const bufferBounds = {
  liquid: [0, 0], balanced: [4, 8], cautious: [12, 18],
} as const;

export function validBuffer(profile: Profile, value: number) {
  const [min, max] = bufferBounds[profile];
  return Number.isInteger(value) && value >= min && value <= max;
}

export function validateProposal(value: unknown): Proposal | undefined {
  if (!value || typeof value !== "object") return;
  const { buffers, recommended } = value as Partial<Proposal>;
  if (!buffers || !recommended || !profiles.includes(recommended) ||
      !profiles.every(id => validBuffer(id, buffers[id]))) return;
  const { liquid, balanced, cautious } = buffers;
  return { recommended, buffers: { liquid, balanced, cautious } };
}

export const terms = ["flexible", "30d", "90d"] as const;
export type TermPreference = typeof terms[number];
export type PlanRequest = Intent & { termPreference: TermPreference; riskPreference: Profile };

const goals: Record<Profile, string> = {
  liquid: "Prioritize liquidity and retain the most free ADA.",
  balanced: "Balance free ADA and downside protection.",
  cautious: "Prioritize downside protection with the largest initial cushion.",
};

export function planMessage(value: unknown) {
  const intent = validateIntent(value);
  if (!intent) return;
  const { termPreference, riskPreference } = value as PlanRequest;
  if (!terms.includes(termPreference) || !profiles.includes(riskPreference)) return;
  const chain = intent.receiveChain === "ethereum-sepolia" ? "Sepolia" : "Cardano Preprod";
  return `Borrow ${intent.borrowUsdc} USDC on ${chain}. Term preference: ${termPreference}. ${goals[riskPreference]}`;
}
