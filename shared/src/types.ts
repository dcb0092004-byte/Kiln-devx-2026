import type { ErrorCode } from "./errors.js";

// Data shapes shared by the frontend, the Solver and the off-chain library.
// This file is the team contract: change it only after all three agree.

export type ReceiveChain = "cardano-preprod" | "ethereum-sepolia";
export type ReceiveAsset = "USDCx" | "USDC";

/**
 * The terms a user agrees to. Their commitment (see commitment.ts) is written
 * into the lock datum and is the receipt token's asset name, so the Solver can
 * check that what was locked on chain matches what was posted to POST /orders.
 */
export interface Terms {
  version: 1;
  /** For example "aave-v3-sepolia-usdc". */
  marketId: string;
  borrowAsset: "USDC";
  /** USDC base units (6 decimals) as an integer string: "25000000" is 25 USDC. */
  borrowAmount: string;
  /** Integer string. */
  collateralLovelace: string;
  receiveChain: ReceiveChain;
  /** addr_test1... for cardano-preprod, 0x... for ethereum-sepolia. */
  receiveAddress: string;
  /** USDCx for cardano-preprod, USDC for ethereum-sepolia. */
  receiveAsset: ReceiveAsset;
  /** The user's Cardano address (bech32). */
  ownerAddress: string;
  /** When the quote expires, POSIX milliseconds. */
  expiresAt: number;
  /** 16 random bytes, lowercase hex. */
  nonce: string;
}

export type StageName = "lock" | "borrow" | "deliver";
export type StageState = "pending" | "submitted" | "confirmed" | "failed" | "simulated";

export interface Stage {
  name: StageName;
  state: StageState;
  txHash?: string;
  explorerUrl?: string;
  updatedAt: number;
  error?: { code: ErrorCode; message: string };
}

/** Local Preprod presentation. The price applies to one original lock only. */
export interface PriceDrop {
  state: "ready" | "running" | "confirmed" | "expired" | "offline";
  reserveLovelace: string;
  expiresAt: number;
  basePrice: number;
  stressPrice: number;
  topUpTxHash?: string;
}

export interface OrderView {
  priceDrop?: PriceDrop;
  /** Equal to lockTxHash. */
  id: string;
  lockTxHash: string;
  terms: Terms;
  /** Always three stages, in the order lock, borrow, deliver. */
  stages: Stage[];
  createdAt: number;
}

export interface Position {
  priceDrop?: PriceDrop;
  orderId: string;
  ownerAddress: string;
  collateralLovelace: string;
  borrowAmount: string;
  borrowAsset: "USDC";
  marketId: string;
  /** Simulated during the hackathon. */
  adaUsdPrice: number;
  liquidationPriceUsd: number;
  /** Collateral value x 0.65 / borrowed value. */
  healthFactor: number;
  status: "active" | "refunded" | "closed";
  /** Most recently confirmed continuation, absent before a TopUp. */
  topUpTxHash?: string;
}

export interface Market {
  id: string;
  /** "Aave", "Liqwid", ... */
  protocol: string;
  /** "Ethereum Sepolia", "Cardano mainnet", ... */
  chain: string;
  asset: string;
  /** 0.052 means 5.2%. */
  borrowApr: number;
  /** Estimated minutes until the funds arrive. */
  estMinutes: number;
  receiveAssets: ReceiveAsset[];
  dataSource: "live" | "mainnet-reference" | "stub";
}

export interface SolverConfig {
  adaUsdPrice: number;
  simulatedPrice: true;
  maxLtv: 0.25;
  liquidationThreshold: 0.65;
  spreadApr: 0.02;
  originationFeeRate: 0.0015;
  minFeeUsd: 0.6;
  maxFeeUsd: 60;
  maxBorrowUsdc: number;
}
