"use client";

import type { SolverConfig } from "@kiln/shared";
import { useEffect, useState } from "react";
import { solver } from "./solver-client";

// Never quote or sign against guessed prices, limits or fee parameters.
export function useSolverConfig() {
  const [config, setConfig] = useState<SolverConfig>();
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    let alive = true;
    solver.config().then(
      (value) => { if (alive) setConfig(value); },
      () => { if (alive) setOffline(true); },
    );
    return () => { alive = false; };
  }, []);
  return { config, offline };
}
