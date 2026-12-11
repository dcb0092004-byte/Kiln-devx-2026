import type { Market } from "@kiln/shared";

import { fetchAaveSepoliaMarket } from "./aave";
import { AAVE_SEPOLIA_SAMPLE, COMING_SOON, LIQWID_SAMPLE } from "./fixtures";
import { fetchLiqwidMarkets } from "./liqwid";

export type MarketSources = {
  aave: () => Promise<Market>;
  liqwid: () => Promise<Market[]>;
};

/** Every market for the Compare page; a failed source falls back to its sample row. */
export async function collectMarkets(sources: MarketSources): Promise<Market[]> {
  const [aave, liqwid] = await Promise.allSettled([sources.aave(), sources.liqwid()]);
  if (aave.status === "rejected") console.warn("[markets] Aave Sepolia unavailable:", String(aave.reason));
  if (liqwid.status === "rejected") console.warn("[markets] Liqwid unavailable:", String(liqwid.reason));
  return [
    aave.status === "fulfilled" ? aave.value : AAVE_SEPOLIA_SAMPLE,
    ...(liqwid.status === "fulfilled" ? liqwid.value : [LIQWID_SAMPLE]),
    ...COMING_SOON,
  ];
}

export const liveSources = (): MarketSources => ({
  aave: () => fetchAaveSepoliaMarket(process.env.SEPOLIA_RPC_URL ?? process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL),
  liqwid: () => fetchLiqwidMarkets(),
});
