import { createHash } from "node:crypto";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { isAddress, zeroAddress } from "viem";
import { API_ROUTES, DELIVERY_DELAYED_AFTER_MS, FRONTEND_DEV_ORIGIN, KilnError, explorerTxUrl,
  parseTerms, termsCommitment, type ErrorCode, type OrderView, type Position, type Stage, type Terms } from "@kiln/shared";
import { credentials, encodeRecipient } from "./cardano.js";
import { market, type Config } from "./config.js";
import type { Order, Store } from "./store.js";

export const MOCK_FAILURE_NONCE = "fa".repeat(16);
export const MOCK_SIMULATED_NONCE = "fd".repeat(16);
type Options = {
  conf: Pick<Config, "mock" | "adaPriceBase" | "maxBorrowBase" | "publicConfig" | "bridgeFee"> & Partial<Pick<Config, "corsOrigins">>;
  store: Store;
  ready: boolean;
  clock?: () => number;
};

function stage(name: Stage["name"], state: Stage["state"], updatedAt: number, hash?: string, chain?: Terms["receiveChain"]): Stage {
  return { name, state, updatedAt, ...(hash && chain ? { txHash: hash, explorerUrl: explorerTxUrl(chain, hash) } : {}) };
}

export function toView(row: Order, now: number, mock: boolean): OrderView {
  const terms = row.terms;
  const elapsed = now - row.createdAt;
  let stages: Stage[];
  if (mock) {
    const scenario = terms.nonce === MOCK_FAILURE_NONCE;
    const lock = elapsed >= 5000;
    const borrowed = elapsed >= 10000;
    const delivered = elapsed >= 15000;
    const simulated = terms.receiveChain === "cardano-preprod" && terms.nonce === MOCK_SIMULATED_NONCE;
    const mockHash = (name: string) => createHash("sha256").update(row.id + ":" + name).digest("hex");
    stages = [
      stage("lock", lock ? "confirmed" : "submitted", row.createdAt + (lock ? 5000 : 0), row.id, "cardano-preprod"),
      stage("borrow", borrowed ? "confirmed" : lock ? "submitted" : "pending", row.createdAt + (borrowed ? 10000 : lock ? 5000 : 0),
        borrowed ? mockHash("be") : undefined, "ethereum-sepolia"),
      stage("deliver", delivered ? scenario ? "failed" : simulated ? "simulated" : "confirmed" : borrowed ? "submitted" : "pending",
        row.createdAt + (delivered ? 15000 : borrowed ? 10000 : 0), delivered && !scenario && !simulated ? mockHash("de") : undefined, terms.receiveChain),
    ];
    if (delivered && scenario) stages[2].error = { code: "DELIVERY_DELAYED", message: "Mock delivery failed" };
  } else {
    stages = [
      stage("lock", row.outputIndex !== undefined ? "confirmed" : "submitted", row.lockTime ?? row.createdAt, row.id, "cardano-preprod"),
      stage("borrow", row.borrowedAt !== undefined ? "confirmed" : row.borrowHash ? "submitted" : "pending",
        row.borrowedAt ?? row.updatedAt, row.borrowHash, "ethereum-sepolia"),
      stage("deliver", row.phase === "delivered" ? "confirmed" : row.deliverHash ? "submitted" : "pending",
        row.updatedAt, row.mintHash ?? row.deliverHash, row.mintHash ? "cardano-preprod" : "ethereum-sepolia"),
    ];
    const failed = row.error;
    if (failed) {
      const step = stages.find(item => item.name === failed.at)!;
      step.state = "failed";
      step.error = { code: failed.code, message: failed.message };
    }
    if (terms.receiveChain === "cardano-preprod" && (row.phase === "relaying" || row.phase === "sending") &&
      row.deliverySubmittedAt !== undefined && now - row.deliverySubmittedAt >= DELIVERY_DELAYED_AFTER_MS) {
      stages[2].error = { code: "DELIVERY_DELAYED", message: "Awaiting evidence of the Cardano mint" };
    }
  }
  return { id: row.id, lockTxHash: row.id, terms, stages, createdAt: row.createdAt };
}

function position(order: Order, adaUsdPrice: number): Position {
  const { ownerAddress, collateralLovelace, borrowAmount, borrowAsset, marketId } = order.terms;
  const liquidationPriceUsd = Number(borrowAmount) / (Number(collateralLovelace) * 0.65);
  return { orderId: order.id, ownerAddress, collateralLovelace, borrowAmount, borrowAsset, marketId,
    adaUsdPrice, liquidationPriceUsd, healthFactor: adaUsdPrice / liquidationPriceUsd, status: order.refunded ? "refunded" : "active" };
}

function parseOrder(body: unknown, conf: Options["conf"]) {
  if (!body || typeof body !== "object" || !("lockTxHash" in body) || !("terms" in body) ||
      typeof body.lockTxHash !== "string" || !/^[a-fA-F0-9]{64}$/.test(body.lockTxHash)) {
    throw new KilnError("INVALID_REQUEST", "Expected terms and a 64-digit lockTxHash");
  }
  const terms = parseTerms(body.terms);
  if (terms.marketId !== market) throw new KilnError("INVALID_REQUEST", "Unsupported market");
  try {
    if (credentials(terms.ownerAddress).type & 1) throw new Error();
    if (terms.receiveChain === "cardano-preprod") encodeRecipient(terms.receiveAddress);
    else if (!isAddress(terms.receiveAddress) || terms.receiveAddress === zeroAddress) throw new Error();
  } catch { throw new KilnError("INVALID_REQUEST", "Invalid owner or recipient payment address"); }
  const borrow = BigInt(terms.borrowAmount);
  const collateral = BigInt(terms.collateralLovelace);
  if (borrow > conf.maxBorrowBase) throw new KilnError("INVALID_REQUEST", "Borrow amount exceeds the Solver limit");
  if (collateral > 45_000_000_000_000_000n) throw new KilnError("INVALID_REQUEST", "Invalid collateral amount");
  if (borrow * 4n * 1_000_000n > collateral * conf.adaPriceBase) {
    throw new KilnError("LTV_TOO_HIGH", "Borrow amount exceeds 25% of collateral value");
  }
  return { id: body.lockTxHash.toLowerCase(), terms, commitment: termsCommitment(terms) };
}

/** An exact origin, or a pattern whose "*" stands for one DNS label (https://kiln-*.vercel.app). */
export function originAllowed(patterns: string[], origin: string) {
  return patterns.some(pattern => {
    if (!pattern.includes("*")) return pattern === origin;
    const [head, tail] = pattern.split("*", 2);
    if (origin.length < head.length + tail.length || !origin.startsWith(head) || !origin.endsWith(tail)) return false;
    return /^[a-z0-9-]+$/i.test(origin.slice(head.length, origin.length - tail.length));
  });
}

export function appFor({ conf, store, ready, clock = Date.now }: Options) {
  const app = new Hono();
  const origins = conf.corsOrigins ?? [FRONTEND_DEV_ORIGIN];
  app.use("*", cors({ origin: origin => originAllowed(origins, origin) ? origin : null }));
  const err = (code: ErrorCode, message: string) => ({ error: { code, message } });
  app.get(API_ROUTES.health, c => c.json({ ok: true as const, mock: conf.mock }));
  app.get(API_ROUTES.config, c => c.json(conf.publicConfig));
  app.post(API_ROUTES.orders, bodyLimit({ maxSize: 8192, onError: c => c.json(err("INVALID_REQUEST", "Order body is too large"), 400) }), async c => {
    let body: unknown;
    try { body = await c.req.json(); } catch { return c.json(err("INVALID_REQUEST", "Invalid JSON body"), 400); }
    const order = parseOrder(body, conf);
    const previous = store.get(order.id);
    if (previous?.commitment === order.commitment) return c.json({ orderId: order.id }, 200);
    if (!conf.mock && (!ready || (order.terms.receiveChain === "cardano-preprod" && conf.bridgeFee === undefined))) {
      return c.json(err("NETWORK_ERROR", "This Solver delivery route is unavailable"), 503);
    }
    if (conf.mock && order.terms.expiresAt < clock()) return c.json(err("QUOTE_EXPIRED", "The quote expired"), 400);
    const result = previous && conf.mock ? "conflict" : store.register({
      ...order, phase: "waiting", createdAt: clock(), updatedAt: clock(),
    });
    if (result === "conflict") return c.json(err("COMMITMENT_MISMATCH", "The lock is already assigned to verified terms"), 400);
    return c.json({ orderId: order.id }, result === "created" ? 201 : 200);
  });
  app.get(API_ROUTES.order, c => {
    const value = store.get(c.req.param("id").toLowerCase());
    return value ? c.json(toView(value, clock(), conf.mock)) : c.json(err("INVALID_REQUEST", "Order not found"), 404);
  });
  app.get(API_ROUTES.positions, c => {
    const owner = c.req.query("owner");
    try { if (!owner || credentials(owner).type & 1) throw new Error(); }
    catch { return c.json(err("INVALID_REQUEST", "Expected owner payment address"), 400); }
    const now = clock();
    return c.json(store.all().filter(row => row.terms.ownerAddress === owner &&
      (conf.mock ? toView(row, now, true).stages[2].state === "confirmed" : row.borrowedAt !== undefined))
      .map(row => position(row, conf.publicConfig.adaUsdPrice)));
  });
  app.notFound(c => c.json(err("INVALID_REQUEST", "Endpoint not found"), 404));
  app.onError((error, c) => error instanceof KilnError
    ? c.json(error.toApiError(), 400) : c.json(err("INTERNAL", "Unexpected Solver error"), 500));
  return app;
}
