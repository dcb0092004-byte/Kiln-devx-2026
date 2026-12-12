import { API_ROUTES, stressPriceForLock, type PriceDrop } from "@kiln/shared";
import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Order, Store } from "./store.js";

type Grant = { reserveLovelace: string; expiresAt: number; seen: number; requested?: number };
const freshMs = 60_000;
const runMs = 180_000;
const localOrigin = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;

// Only the operator of an explicitly enabled loopback Solver may run a demo.
// Heartbeats come from watch-wallet after it matches the two unspent outputs.
// Never persist a low price, update /config, or accept an arbitrary price.
export function installPriceDemo(app: Hono, store: Store, clock: () => number, origins: string[], basePrice: number) {
  const grants = new Map<string, Grant>();
  const describe = (order: Order): PriceDrop | undefined => {
    if (order.phase !== "delivered" || order.refunded || !order.refundAfter) return;
    const grant = grants.get(order.id);
    const spent = order.continuation;
    if (!grant && !spent) return;
    const original = BigInt(order.terms.collateralLovelace);
    const reserveLovelace = spent ? String(BigInt(spent.collateral) - original) : grant!.reserveLovelace;
    const expiresAt = grant?.expiresAt ?? Number(order.refundAfter);
    const stressPrice = Number(stressPriceForLock(BigInt(order.terms.borrowAmount), original)) / 1e6;
    if (!(stressPrice > 0 && stressPrice < basePrice)) return;
    const now = clock();
    const state = spent ? "confirmed" : now >= expiresAt ? "expired" :
      grant?.requested !== undefined && now - grant.requested < runMs ? "running" :
      !grant || now - grant.seen >= freshMs ? "offline" : "ready";
    return { state, reserveLovelace, expiresAt, basePrice, stressPrice, topUpTxHash: spent?.hash };
  };

  app.post(API_ROUTES.reserveWatch, bodyLimit({ maxSize: 512 }), async c => {
    if (c.req.header("origin") || !c.req.header("content-type")?.startsWith("application/json")) {
      return c.json({ error: "Local watcher only" }, 403);
    }
    const body = await c.req.json().catch(() => null);
    const order = store.get(c.req.param("id"));
    const now = clock();
    if (!order || order.phase !== "delivered" || order.refunded || order.continuation ||
        !order.refundAfter || body?.commitment !== order.commitment ||
        !Number.isSafeInteger(body.expiresAt) || body.expiresAt <= now || body.expiresAt > Number(order.refundAfter) ||
        typeof body.reserveLovelace !== "string" || !/^[1-9]\d{0,16}$/.test(body.reserveLovelace)) {
      return c.json({ error: "Invalid reserve" }, 409);
    }
    const prior = grants.get(order.id);
    if (prior && (prior.reserveLovelace !== body.reserveLovelace || prior.expiresAt !== body.expiresAt)) {
      return c.json({ error: "Reserve changed" }, 409);
    }
    grants.set(order.id, { reserveLovelace: body.reserveLovelace, expiresAt: body.expiresAt, seen: now,
      requested: prior?.requested });
    const demo = describe(order);
    return c.json({ trigger: demo?.state === "running" });
  });

  app.post(API_ROUTES.priceDrop, bodyLimit({ maxSize: 512 }), async c => {
    const origin = c.req.header("origin") ?? "";
    if (!localOrigin.test(origin) || !origins.includes(origin) || !c.req.header("content-type")?.startsWith("application/json")) {
      return c.json({ error: { code: "INVALID_REQUEST", message: "Local demo only" } }, 403);
    }
    const body = await c.req.json().catch(() => null);
    const order = store.get(c.req.param("id"));
    const demo = order && describe(order);
    if (!order || !demo || demo.state !== "ready" || body?.ownerAddress !== order.terms.ownerAddress ||
        body?.reserveLovelace !== demo.reserveLovelace || body?.stressPrice !== demo.stressPrice) {
      return c.json({ error: { code: "INVALID_REQUEST", message: "Refresh the position before starting a price drop" } }, 409);
    }
    grants.get(order.id)!.requested = clock();
    return c.json({ ok: true }, 202);
  });
  return describe;
}
