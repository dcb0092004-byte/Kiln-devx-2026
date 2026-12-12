"use client";

import type { ReceiveChain, Terms } from "@kiln/shared";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";

// The borrow flow's state across pages (dev plan L1): kept in React state and
// mirrored to sessionStorage, so a refresh does not lose it.

export type FlowState = {
  /** USDC, as typed ("25" or "25.5"). */
  amount: string;
  selectedMarketId?: string;
  /** The selected market's borrow APR when it was chosen (0.052 = 5.2%). */
  marketApr?: number;
  riskAccepted?: boolean;
  /** addr_test1... (USDCx on Cardano) or 0x... (USDC on Sepolia). Empty: the wallet's address. */
  receiveAddress?: string;
  /** Where the borrowed funds should arrive. Chosen on the amount page. */
  receiveChain?: ReceiveChain;
  /** The terms of the last submitted lock. */
  terms?: Terms;
};

const KEY = "kiln.flow.v1";
export const EMPTY_FLOW: FlowState = { amount: "" };

type FlowContext = {
  flow: FlowState;
  /** False until sessionStorage has been read (after the first render). */
  hydrated: boolean;
  update: (patch: Partial<FlowState>) => void;
  reset: () => void;
};

const Ctx = createContext<FlowContext | null>(null);

export function FlowProvider({ children }: { children: ReactNode }) {
  const [flow, setFlow] = useState<FlowState>(EMPTY_FLOW);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as FlowState & { termPreference?: unknown };
        delete parsed.termPreference;
        // eslint-disable-next-line react-hooks/set-state-in-effect -- reading browser storage after hydration
        setFlow({ ...EMPTY_FLOW, ...parsed });
      }
    } catch {
      // A corrupt entry is ignored.
    }
    setHydrated(true);
  }, []);

  const persist = useCallback((next: FlowState) => {
    try {
      sessionStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // Storage may be unavailable (private mode); the flow still works in memory.
    }
    return next;
  }, []);

  const update = useCallback(
    (patch: Partial<FlowState>) => setFlow((prev) => persist({ ...prev, ...patch })),
    [persist],
  );
  const reset = useCallback(() => setFlow(persist(EMPTY_FLOW)), [persist]);

  const value = useMemo(() => ({ flow, hydrated, update, reset }), [flow, hydrated, update, reset]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useFlow(): FlowContext {
  const ctx = useContext(Ctx);
  if (ctx === null) throw new Error("useFlow must be used inside <FlowProvider>");
  return ctx;
}
