import type { Market, OrderView, Position, SolverConfig, Terms } from "./types.js";

// The Solver HTTP API. The Solver serves it (default port 8787, CORS allowing
// http://localhost:3000) and the frontend calls it; both use these types.
// Every non-2xx response has an ApiError body (see errors.ts).
//
//   GET  /health                   -> HealthResponse
//   GET  /config                   -> SolverConfig
//   POST /orders                   CreateOrderRequest -> 201 CreateOrderResponse
//                                  same lockTxHash again -> 200 with the same orderId
//                                  bad input -> 400 ApiError
//   GET  /orders/:id               -> OrderView, or 404 ApiError
//   GET  /positions?owner=addr...  -> Position[]

export const SOLVER_DEFAULT_PORT = 8787;
export const FRONTEND_DEV_ORIGIN = "http://localhost:3000";

export const API_PATHS = {
  health: "/health",
  config: "/config",
  orders: "/orders",
  order: (id: string) => `/orders/${encodeURIComponent(id)}`,
  positions: (owner: string) => `/positions?owner=${encodeURIComponent(owner)}`,
} as const;

/** Route patterns, for registering handlers on the Solver side. */
export const API_ROUTES = {
  health: "/health",
  config: "/config",
  orders: "/orders",
  order: "/orders/:id",
  positions: "/positions",
} as const;

export interface HealthResponse {
  ok: true;
  mock: boolean;
}

export type ConfigResponse = SolverConfig;

export interface CreateOrderRequest {
  terms: Terms;
  /** The hash of the lock transaction the user signed (64 hex chars). */
  lockTxHash: string;
}

export interface CreateOrderResponse {
  orderId: string;
}

export type GetOrderResponse = OrderView;
export type GetPositionsResponse = Position[];

/** Served by the frontend's own /api/markets route (L9), not by the Solver. */
export type GetMarketsResponse = Market[];
