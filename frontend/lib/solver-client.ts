import {
  API_PATHS,
  type CreateOrderRequest,
  type CreateOrderResponse,
  type HealthResponse,
  isApiError,
  KilnError,
  type OrderView,
  type Position,
  SOLVER_DEFAULT_PORT,
  type SolverConfig,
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
    config: () => request<SolverConfig>(API_PATHS.config),
    createOrder: (req: CreateOrderRequest) =>
      request<CreateOrderResponse>(API_PATHS.orders, { method: "POST", body: JSON.stringify(req) }),
    getOrder: (id: string) => request<OrderView>(API_PATHS.order(id)),
    getPositions: (owner: string) => request<Position[]>(API_PATHS.positions(owner)),
  };
}

export const solver = createSolverClient();
