import type { Market } from "@kiln/shared";

// Sample markets (dev plan L4). The Compare page falls back to these when a
// live source fails; a supported market's sample row stays selectable and is
// labelled "Sample data", the others are "Coming soon".

/** The markets the Solver can borrow on. */
export const SUPPORTED_MARKET_IDS = new Set(["aave-v3-sepolia-usdc"]);
export const AAVE_SEPOLIA_MARKET_ID = "aave-v3-sepolia-usdc";

export const AAVE_SEPOLIA_SAMPLE: Market = {
  id: AAVE_SEPOLIA_MARKET_ID,
  protocol: "Aave V3",
  chain: "Ethereum Sepolia",
  asset: "USDC",
  borrowApr: 0.052,
  estMinutes: 5,
  receiveAssets: ["USDCx", "USDC"],
  dataSource: "stub",
};

export const LIQWID_SAMPLE: Market = {
  id: "liqwid-usdcx",
  protocol: "Liqwid",
  chain: "Cardano mainnet",
  asset: "USDCx",
  borrowApr: 0.11,
  estMinutes: 1,
  receiveAssets: [],
  dataSource: "stub",
};

export const COMING_SOON: Market[] = [
  {
    id: "compound-v3-sepolia-usdc",
    protocol: "Compound V3",
    chain: "Ethereum Sepolia",
    asset: "USDC",
    borrowApr: 0.061,
    estMinutes: 5,
    receiveAssets: ["USDCx", "USDC"],
    dataSource: "stub",
  },
  {
    id: "morpho-base-sepolia-usdc",
    protocol: "Morpho",
    chain: "Base Sepolia",
    asset: "USDC",
    borrowApr: 0.058,
    estMinutes: 6,
    receiveAssets: ["USDC"],
    dataSource: "stub",
  },
];

export const FIXTURE_MARKETS: Market[] = [AAVE_SEPOLIA_SAMPLE, LIQWID_SAMPLE, ...COMING_SOON];

export type MarketLabel = "live" | "mainnet-reference" | "sample" | "soon";

export function marketLabel(m: Market): MarketLabel {
  if (m.dataSource === "live") return "live";
  if (m.dataSource === "mainnet-reference") return "mainnet-reference";
  return SUPPORTED_MARKET_IDS.has(m.id) ? "sample" : "soon";
}

export const isSelectable = (m: Market) => SUPPORTED_MARKET_IDS.has(m.id);
