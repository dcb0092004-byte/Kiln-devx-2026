import { AaveV3Sepolia } from "@bgd-labs/aave-address-book";
import type { Market } from "@kiln/shared";
import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";

import { POOL_GET_RESERVE_DATA_ABI } from "./aave-abi";
import { AAVE_SEPOLIA_SAMPLE } from "./fixtures";

// Aave V3 on Sepolia: the USDC variable borrow rate, live (dev plan L9).
// currentVariableBorrowRate is in ray (1e27) per year.

export const RAY = 10n ** 27n;

export function rayToApr(rate: bigint): number {
  return Number((rate * 1_000_000n) / RAY) / 1_000_000;
}

export async function fetchAaveSepoliaMarket(rpcUrl?: string): Promise<Market> {
  const client = createPublicClient({ chain: sepolia, transport: http(rpcUrl || undefined, { timeout: 8000 }) });
  const reserve = await client.readContract({
    address: AaveV3Sepolia.POOL,
    abi: POOL_GET_RESERVE_DATA_ABI,
    functionName: "getReserveData",
    args: [AaveV3Sepolia.ASSETS.USDC.UNDERLYING],
  });
  return { ...AAVE_SEPOLIA_SAMPLE, borrowApr: rayToApr(reserve.currentVariableBorrowRate), dataSource: "live" };
}
