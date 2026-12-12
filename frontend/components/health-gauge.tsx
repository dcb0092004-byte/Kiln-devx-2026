import { healthBand } from "@/lib/risk";

const MAX = 4;

/** Health factor on a plain track. The tick at 1.0 marks liquidation. */
export function HealthGauge({ hf, label }: { hf: number; label: string }) {
  const pos = Math.max(0, Math.min(1, hf / MAX)) * 100;
  const band = healthBand(hf);
  const digits = hf < 1 ? 3 : 2;
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="text-caption font-medium text-ink-soft">{label}</span>
        <span className={`figure text-2xl font-normal ${band === "danger" ? "text-danger" : band === "warning" ? "text-cinnabar" : "text-cobalt"}`}>
          {Number.isFinite(hf) ? hf.toFixed(digits) : "∞"}
        </span>
      </div>
      <div
        className="relative mt-4 h-1 rounded-full bg-line"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={MAX}
        aria-valuenow={Number(hf.toFixed(digits))}
        aria-label={label}
        aria-valuetext={band}
      >
        <span className="absolute inset-y-[-4px] w-px bg-ink-soft" style={{ left: `${100 / MAX}%` }} title="1.0" />
        <span
          className="absolute top-1/2 motion-safe:transition-[left] motion-safe:duration-500 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-cinnabar"
          style={{ left: `${pos}%` }}
        />
      </div>
      <div className="figure relative mt-2 flex justify-between text-xs text-ink-soft">
        <span>0</span>
        <span className="absolute -translate-x-1/2" style={{ left: `${100 / MAX}%` }}>1.0</span>
        <span className="ml-auto">{MAX}+</span>
      </div>
    </div>
  );
}
