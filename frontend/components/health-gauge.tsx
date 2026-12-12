import { healthBand } from "@/lib/risk";

const MAX = 4;

/** Health factor on a plain track. The number is cinnabar; 1.0 is the liquidation mark. */
export function HealthGauge({ hf, label }: { hf: number; label: string }) {
  const pos = Math.max(0, Math.min(1, hf / MAX)) * 100;
  const band = healthBand(hf);
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="text-xs font-medium text-ink-soft">{label}</span>
        <span className="figure font-display text-3xl font-normal text-cinnabar">
          {Number.isFinite(hf) ? hf.toFixed(2) : "∞"}
        </span>
      </div>
      <div
        className="relative mt-4 h-1 rounded-full bg-line"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={MAX}
        aria-valuenow={Number(hf.toFixed(2))}
        aria-label={label}
        aria-valuetext={band}
      >
        <span className="absolute inset-y-[-4px] w-px bg-ink-soft" style={{ left: `${100 / MAX}%` }} title="1.0" />
        <span
          className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-cinnabar"
          style={{ left: `${pos}%` }}
        />
      </div>
      <div className="figure mt-2 flex justify-between text-[10px] text-ink-soft">
        <span>0</span>
        <span style={{ marginLeft: `${100 / MAX - 4}%` }}>1.0</span>
        <span className="ml-auto">{MAX}+</span>
      </div>
    </div>
  );
}
