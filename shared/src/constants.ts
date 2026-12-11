import type { ReceiveChain } from "./types.js";

// Constants the frontend, the Solver and the off-chain library share. Every
// address below was checked against its official source (see the dev plan,
// section 16). Other code imports them from here instead of repeating them.

// --- Aave V3 on Ethereum Sepolia --------------------------------------------
// The same values ship in @bgd-labs/aave-address-book (AaveV3Sepolia.*).

export const AAVE_SEPOLIA_POOL = "0x6Ae43d3271ff6888e7Fc43Fd7321a503ff738951";
/** Aave's test-token faucet contract. */
export const AAVE_SEPOLIA_FAUCET = "0xC959483DBa39aa9E78757139af0e9a2EDEb3f42D";
/** Aave's own test USDC (6 decimals). Not the same token as Circle's USDC. */
export const AAVE_SEPOLIA_USDC = "0x94a9D9AC8a22534E3FaCa9F4e7F2E2cf85d5E4C8";
/** Aave's test WETH, which the Solver supplies as collateral. */
export const AAVE_SEPOLIA_WETH = "0xC558DBdd856501FCd9aaF1E62eae57A9F0629a3c";

// --- Circle on Ethereum Sepolia and Cardano preprod -------------------------

/** Circle's test USDC on Sepolia. xReserve accepts only this token. */
export const CIRCLE_SEPOLIA_USDC = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238";
export const XRESERVE_SEPOLIA = "0x008888878f94C0d87defdf0B07f46B93C1934442";
/** xReserve's remote domain for Cardano. */
export const XRESERVE_CARDANO_DOMAIN = 10004;
/** USDCx on preprod: a 56-hex-char policy id followed by "USDCx" in hex. */
export const USDCX_PREPROD_UNIT =
  "31dde3db98ad05feb688d4dbb146b3b6054e1246cbcef98c79b0bf665553444378";
export const USDCX_PREPROD_POLICY_ID = USDCX_PREPROD_UNIT.slice(0, 56);

// --- Market data ------------------------------------------------------------

/** Liqwid's mainnet GraphQL API. Send the header X-App-Source: kiln. */
export const LIQWID_GRAPHQL = "https://v2.api.liqwid.finance/graphql";
export const LIQWID_APP_SOURCE = "kiln";

// --- Explorers --------------------------------------------------------------

export const EXPLORER_CARDANO_TX = "https://preprod.cardanoscan.io/transaction/";
export const EXPLORER_SEPOLIA_TX = "https://sepolia.etherscan.io/tx/";

/** The explorer link for a transaction on one of Kiln's two chains. */
export function explorerTxUrl(chain: ReceiveChain, txHash: string): string {
  const hash = chain === "ethereum-sepolia" && !txHash.startsWith("0x") ? `0x${txHash}` : txHash;
  return (chain === "cardano-preprod" ? EXPLORER_CARDANO_TX : EXPLORER_SEPOLIA_TX) + hash;
}

// --- Units and risk parameters ----------------------------------------------

export const USDC_DECIMALS = 6;
export const LOVELACE_PER_ADA = 1_000_000n;

/**
 * Risk and fee parameters (dev plan, section 3.3). The Solver's GET /config
 * returns the same values, plus the price it is using.
 */
export const RISK_PARAMS = {
  maxLtv: 0.25,
  liquidationThreshold: 0.65,
  spreadApr: 0.02,
  originationFeeRate: 0.0015,
  minFeeUsd: 0.6,
  maxFeeUsd: 60,
  minSolverHealthFactor: 1.5,
} as const;

/** How long a quote stays valid after the Review page builds the terms. */
export const QUOTE_TTL_MS = 10 * 60 * 1000;
/** After this long without confirmation, the deliver stage reports DELIVERY_DELAYED. */
export const DELIVERY_DELAYED_AFTER_MS = 15 * 60 * 1000;
