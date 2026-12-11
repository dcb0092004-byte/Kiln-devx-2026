import { config as dotenv } from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { FRONTEND_DEV_ORIGIN, RISK_PARAMS, SOLVER_DEFAULT_PORT, type SolverConfig } from "@kiln/shared";

export const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const market = "aave-v3-sepolia-usdc";

const optional = z.preprocess(value => typeof value === "string" && !value.trim() ? undefined : value, z.string().trim().optional());
const decimal = z.string().regex(/^\d+(\.\d{1,6})?$/);
const envSchema = z.object({
  MOCK: z.enum(["0", "1"]).default("0"),
  PORT: z.coerce.number().int().min(0).max(65535).default(SOLVER_DEFAULT_PORT),
  // A host such as Render needs 0.0.0.0; locally the Solver stays on loopback.
  HOST: z.string().trim().min(1).default("127.0.0.1"),
  // Comma-separated browser origins; "*" stands for one DNS label (https://kiln-*.vercel.app).
  CORS_ORIGINS: optional,
  ADA_USD_PRICE: decimal.refine(value => Number(value) > 0 && Number(value) <= 1_000_000).default("0.40"),
  MAX_BORROW_USDC: decimal.refine(value => Number(value) > 0 && Number(value) <= 1_000_000).default("100"),
  MIN_HEALTH_FACTOR: decimal.refine(value => Number(value) >= RISK_PARAMS.minSolverHealthFactor && Number(value) <= 100).default("1.5"),
  MAX_RETRIES: z.coerce.number().int().min(0).max(20).default(3),
  POLL_INTERVAL_MS: z.coerce.number().int().min(1000).max(600_000).default(20_000),
  INDEXER_URL: optional,
  CARDANO_NETWORK: optional,
  DEMETER_API_KEY: optional,
  SEPOLIA_RPC_URL: optional,
  SOLVER_EVM_PRIVATE_KEY: optional,
  SOLVER_DB_PATH: optional,
  XRESERVE_FEE_USDC: optional,
});

export function units(value: string) {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, "0"));
}

export function loadConfig() {
  dotenv({ path: resolve(root, ".env") });
  dotenv({ path: resolve(root, "solver/.env.local") });
  const result = envSchema.safeParse({ ...process.env, ...(process.argv.includes("--mock") ? { MOCK: "1" } : {}) });
  if (!result.success) throw new Error("Invalid Solver configuration: " + result.error.issues.map(issue => issue.path.join(".")).join(", "));
  const env = result.data;
  if (env.XRESERVE_FEE_USDC !== undefined && (!decimal.safeParse(env.XRESERVE_FEE_USDC).success || Number(env.XRESERVE_FEE_USDC) > 100)) {
    throw new Error("Invalid XRESERVE_FEE_USDC");
  }
  const { minSolverHealthFactor: _health, ...risk } = RISK_PARAMS;
  const publicConfig: SolverConfig = { ...risk, simulatedPrice: true, adaUsdPrice: Number(env.ADA_USD_PRICE), maxBorrowUsdc: Number(env.MAX_BORROW_USDC) };
  return {
    ...env, mock: env.MOCK === "1", publicConfig, adaPriceBase: units(env.ADA_USD_PRICE),
    maxBorrowBase: units(env.MAX_BORROW_USDC), minHealthWad: units(env.MIN_HEALTH_FACTOR) * 1_000_000_000_000n,
    bridgeFee: env.XRESERVE_FEE_USDC === undefined ? undefined : units(env.XRESERVE_FEE_USDC),
    dbPath: resolve(root, env.SOLVER_DB_PATH ?? "solver/data/kiln.db"),
    corsOrigins: env.CORS_ORIGINS?.split(",").map(origin => origin.trim()).filter(Boolean) ?? [FRONTEND_DEV_ORIGIN],
  };
}
export type Config = ReturnType<typeof loadConfig>;
