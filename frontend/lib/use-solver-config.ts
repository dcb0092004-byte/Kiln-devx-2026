"use client";

import { RISK_PARAMS, type SolverConfig } from "@kiln/shared";
import { useCallback, useEffect, useState } from "react";

import { solver } from "./solver-client";

/** Used until GET /config answers, and if the Solver cannot be reached. */
export const DEFAULT_CONFIG: SolverConfig = {
  adaUsdPrice: 0.4,
  simulatedPrice: true,
  maxLtv: RISK_PARAMS.maxLtv,
  liquidationThreshold: RISK_PARAMS.liquidationThreshold,
  spreadApr: RISK_PARAMS.spreadApr,
  originationFeeRate: RISK_PARAMS.originationFeeRate,
  minFeeUsd: RISK_PARAMS.minFeeUsd,
  maxFeeUsd: RISK_PARAMS.maxFeeUsd,
  maxBorrowUsdc: 100,
};

let pending: Promise<SolverConfig> | undefined;

/** One shared request. A failed request clears itself so Retry can ask again. */
function loadConfig(): Promise<SolverConfig> {
  if (pending === undefined) {
    const request = solver.config();
    pending = request;
    request.catch(() => {
      if (pending === request) pending = undefined;
    });
  }
  return pending;
}

/** GET /config once per page load, shared by every page. */
export function useSolverConfig(): { config: SolverConfig; loading: boolean; offline: boolean; retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({ config: DEFAULT_CONFIG, loading: true, offline: false });
  useEffect(() => {
    let alive = true;
    loadConfig().then(
      (config) => alive && setState({ config, loading: false, offline: false }),
      () => alive && setState({ config: DEFAULT_CONFIG, loading: false, offline: true }),
    );
    return () => {
      alive = false;
    };
  }, [attempt]);
  const retry = useCallback(() => {
    pending = undefined;
    setState((prev) => ({ ...prev, loading: true, offline: false }));
    setAttempt((n) => n + 1);
  }, []);
  return { ...state, retry };
}
