import { Suspense } from "react";
import { Simulation } from "./simulation";

export default function SimulationPage() {
  return <Suspense fallback={<div className="tile h-72 animate-pulse" />}><Simulation /></Suspense>;
}
