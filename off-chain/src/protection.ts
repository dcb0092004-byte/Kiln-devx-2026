import { API_PATHS, API_ROUTES, stressPriceForLock, termsCommitment, toBaseUnits, type HealthResponse, type OrderView, type SolverConfig } from "@kiln/shared";
import type { LockDatum } from "./kiln.js";

export class SolverOffline extends Error {}

// Trust the explicitly selected testnet Solver for delivery status and simulated prices.
export async function protectionPrice(base: URL, id: string, lock: LockDatum,
  grant?: { amount: bigint; expiresAt: number }): Promise<bigint | undefined> {
  async function get<T>(path: string): Promise<T> {
    const response = await fetch(new URL(path, base), { signal: AbortSignal.timeout(10_000), redirect: "error", headers: { "Cache-Control": "no-cache" } })
      .catch(() => { throw new SolverOffline(); });
    if (response.status >= 500) throw new SolverOffline();
    if (!response.ok) throw new Error(`Solver ${path} returned HTTP ${response.status}`);
    return await response.json() as T;
  }
  const health = await get<HealthResponse>(API_ROUTES.health);
  if (health.ok !== true || health.mock !== false) throw new Error("Protection requires a live Solver");
  const order = await get<OrderView>(API_ROUTES.order.replace(":id", id));
  if (order.id !== id || order.lockTxHash !== id || termsCommitment(order.terms) !== lock.termsCommitment) {
    throw new Error("Solver order does not match the selected lock");
  }
  if (BigInt(order.terms.borrowAmount) !== lock.borrowAmount || BigInt(order.terms.collateralLovelace) !== lock.collateral ||
      order.stages[0]?.txHash !== id) throw new Error("Solver order does not match lock amounts or hash");
  if (order.stages.some(stage => stage.state === "failed" || stage.state === "simulated")) {
    throw new Error("Protection unavailable for failed or simulated orders");
  }
  if (!["lock", "borrow", "deliver"].every((name, i) =>
    order.stages[i]?.name === name && order.stages[i]?.state === "confirmed" && order.stages[i]?.txHash)) return;
  const config = await get<SolverConfig>(API_ROUTES.config);
  if (config.simulatedPrice !== true || config.liquidationThreshold !== 0.65 || !(config.adaUsdPrice > 0)) {
    throw new Error("Invalid demo price or liquidation threshold");
  }
  let price = BigInt(toBaseUnits(String(config.adaUsdPrice)));
  if (grant && health.priceDemo === true && base.hostname === "127.0.0.1") {
    const response = await fetch(new URL(API_PATHS.reserveWatch(id), base), {
      method: "POST", signal: AbortSignal.timeout(10_000), redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ commitment: lock.termsCommitment, reserveLovelace: String(grant.amount), expiresAt: grant.expiresAt }),
    });
    if (!response.ok) throw new SolverOffline();
    if ((await response.json() as { trigger?: boolean }).trigger === true) {
      price = stressPriceForLock(lock.borrowAmount, lock.collateral);
    }
  }
  if (lock.collateral * price * 65n < lock.borrowAmount * 100_000_000n) return price;
}
