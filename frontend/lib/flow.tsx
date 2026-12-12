"use client";

import type { Profile, TermPreference } from "./agent";
import type { Quote } from "./strategies";
import type { Terms } from "@kiln/shared";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";

// The borrow flow's state across pages (dev plan L1): kept in React state and
// mirrored to sessionStorage, so a refresh does not lose it.

export type { TermPreference } from "./agent";

export type FlowState = {
  /** USDC, as typed ("25" or "25.5"). */
  amount: string;
  quote?: Quote;
  /** Inactive while borrowing without protection. Revalidate before restoring. */
  savedQuote?: Quote;
  mode?: "protected" | "standard";
  marketSample?: boolean;
  riskPreference?: Profile;
  termPreference: TermPreference;
  selectedMarketId?: string;
  /** The selected market's borrow APR when it was chosen (0.052 = 5.2%). */
  marketApr?: number;
  riskAccepted?: boolean;
  acceptedPrice?: number;
  /** addr_test1... (USDCx on Cardano) or 0x... (USDC on Sepolia). Empty: the wallet's address. */
  receiveAddress?: string;
  receiveChain?: Terms["receiveChain"];
  pending?: { terms: Terms; lockTxHash: string };
  /** The terms of the last submitted lock. */
  terms?: Terms;
};

const KEY = "kiln.flow.v1";
export const EMPTY_FLOW: FlowState = { amount: "", termPreference: "flexible" };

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
        const prior = JSON.parse(saved) as FlowState;
        // Never reuse a pre-migration Smart Wallet quote or demo recipient.
        // eslint-disable-next-line react-hooks/set-state-in-effect -- restore saved flow after hydration
        setFlow(prior.mode || prior.pending ? { ...EMPTY_FLOW, ...prior } : {
          ...EMPTY_FLOW, amount: prior.amount ?? "", receiveChain: prior.receiveChain,
        });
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
