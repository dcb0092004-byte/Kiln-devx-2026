import {
  API_PATHS,
  fromBaseUnits,
  type UsdcxLimit,
  type CreateOrderRequest,
  type CreateOrderResponse,
  type HealthResponse,
  isApiError,
  KilnError,
  type OrderView,
  type Position,
  type PriceDrop,
  SOLVER_DEFAULT_PORT,
  type SolverConfig,
  type Terms,
} from "@kiln/shared";

// A typed client for the Solver API (shared/src/api.ts). Non-2xx responses
// become KilnErrors with the Solver's error code; an unreachable Solver is
// NETWORK_ERROR. A free hosted Solver may sleep, and its first answer can take
// about a minute, so requests wait up to 90 s.

export const SOLVER_URL = process.env.NEXT_PUBLIC_SOLVER_URL || `http://localhost:${SOLVER_DEFAULT_PORT}`;
const TIMEOUT_MS = 90_000;

export type SolverClient = ReturnType<typeof createSolverClient>;

export function createSolverClient(base: string = SOLVER_URL, fetchImpl: typeof fetch = (...a) => fetch(...a)) {
  const baseUrl = base.replace(/\/+$/, "");
  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    let res: Response;
    try {
      res = await fetchImpl(`${baseUrl}${path}`, {
        ...init,
        headers: { "content-type": "application/json", ...init?.headers },
        signal: init?.signal ?? AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw new KilnError("NETWORK_ERROR", `Cannot reach the Solver at ${baseUrl}: ${(err as Error).message}`);
    }
    const body: unknown = await res.json().catch(() => undefined);
    if (!res.ok) {
      if (isApiError(body)) throw new KilnError(body.error.code, body.error.message);
      throw new KilnError(res.status >= 500 ? "INTERNAL" : "NETWORK_ERROR", `The Solver answered HTTP ${res.status}`);
    }
    return body as T;
  }

  return {
    baseUrl,
    health: () => request<HealthResponse>(API_PATHS.health),
    config: async () => {
      const c = await request<SolverConfig>(API_PATHS.config, { cache: "no-store" });
      if (!c || c.simulatedPrice !== true ||
          ![c.maxBorrowUsdc, c.adaUsdPrice, c.maxLtv, c.liquidationThreshold].every(v => Number.isFinite(v) && v > 0) ||
          ![c.spreadApr, c.originationFeeRate, c.minFeeUsd, c.maxFeeUsd].every(v => Number.isFinite(v) && v >= 0) ||
          c.maxLtv >= c.liquidationThreshold || c.liquidationThreshold > 1 || c.minFeeUsd > c.maxFeeUsd) {
        throw new KilnError("INVALID_REQUEST", "Incomplete Solver quote");
      }
      return c;
    },
    usdcxLimit: async () => {
      const limit = await request<UsdcxLimit>(API_PATHS.usdcxLimit, { cache: "no-store" });
      if (typeof limit?.maxPrincipal !== "string" || !/^\d{1,16}$/.test(limit.maxPrincipal)) {
        throw new KilnError("INVALID_REQUEST", "Invalid USDCx limit");
      }
      return fromBaseUnits(limit.maxPrincipal);
    },
    preflight: (terms: Terms) => request<{ ok: true }>(API_PATHS.preflight, { method: "POST", body: JSON.stringify({ terms }) }),
    createOrder: (req: CreateOrderRequest) =>
      request<CreateOrderResponse>(API_PATHS.orders, { method: "POST", body: JSON.stringify(req) }),
    getOrder: (id: string) => request<OrderView>(API_PATHS.order(id), { cache: "no-store" }),
    priceDrop: (id: string, ownerAddress: string, demo: PriceDrop) =>
      request<{ ok: true }>(API_PATHS.priceDrop(id), { method: "POST",
        body: JSON.stringify({ ownerAddress, reserveLovelace: demo.reserveLovelace, stressPrice: demo.stressPrice }) }),
    getPositions: (owner: string) => request<Position[]>(API_PATHS.positions(owner)),
  };
}

export const solver = createSolverClient();
