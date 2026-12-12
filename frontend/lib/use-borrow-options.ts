"use client";

import { useEffect, useState } from "react";
import { DEMO_ADDRESS, USE_TX_STUB } from "./env";
import { useFlow } from "./flow";
import { solver } from "./solver-client";
import { strategies } from "./strategies";
import { useSolverConfig } from "./use-solver-config";
import { amountError } from "./validate";
import { useWallet } from "./wallet";

// Amount and Strategy must agree on wallet, delivery capacity and quote eligibility.
export function useBorrowOptions() {
  const { flow } = useFlow();
  const { connected } = useWallet();
  const { config, offline } = useSolverConfig();
  const chain = flow.receiveChain ?? "ethereum-sepolia";
  const bridge = !USE_TX_STUB && chain === "cardano-preprod";
  const [limit, setLimit] = useState<string | null>();
  useEffect(() => {
    if (!bridge) return;
    let alive = true;
    const refresh = async () => {
      const value = await solver.usdcxLimit().catch(() => null);
      if (alive) setLimit(value);
    };
    void refresh();
    window.addEventListener("focus", refresh);
    return () => {
      alive = false;
      window.removeEventListener("focus", refresh);
    };
  }, [bridge]);

  if (!config) return { config, offline } as const;
  const demo = USE_TX_STUB && (!connected || connected.demo);
  const owner = demo ? DEMO_ADDRESS : connected?.address;
  const funds = demo ? null : connected?.lovelace;
  const amount = flow.amount.trim();
  const cap = bridge ? Math.min(Number(limit ?? 0), config.maxBorrowUsdc) : config.maxBorrowUsdc;
  const error = amountError(amount, cap);
  const balance = funds === null ? null : funds?.toString();
  const quote = flow.mode === "standard" ? flow.savedQuote : flow.quote;
  const options = !error && quote && balance === quote.balance && owner === quote.owner &&
    quote.intent?.borrowUsdc === amount && quote.intent.receiveChain === chain ? strategies(quote, config) : [];
  const selected = options.find(option => option.id === quote?.selected);
  const blocked = flow.pending ? "protect.retry" : !owner ? "wallet.needed" : connected?.networkId === 1 ? "wallet.wrongNetwork"
    : funds === undefined ? "protect.unavailable" : undefined;
  return {
    config, offline, chain, bridge, limit, clearLimit: () => setLimit(undefined),
    demo, owner, funds, amount, cap, error, quote, options, selected, blocked,
  } as const;
}
