import { healthBand } from "@/lib/risk";

const MAX = 4;

/**
 * A kiln-thermometer for the health factor: hot (liquidation at 1.0) on the
 * left, cool and safe on the right.
 */
export function HealthGauge({ hf, label }: { hf: number; label: string }) {
  const pos = Math.max(0, Math.min(1, hf / MAX)) * 100;
  const band = healthBand(hf);
  const digits = hf < 1 ? 3 : 2;
  const color = band === "danger" ? "text-danger" : band === "warning" ? "text-amber" : "text-glaze";
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="text-xs font-semibold uppercase tracking-[0.14em] text-ink-soft">{label}</span>
        <span className={`figure font-display text-3xl ${color}`}>{Number.isFinite(hf) ? hf.toFixed(digits) : "∞"}</span>
      </div>
      <div
        className="relative mt-3 h-3 rounded-full"
        style={{
          background:
            "linear-gradient(90deg, var(--color-danger) 0%, var(--color-ember) 22%, var(--color-amber) 45%, var(--color-glaze) 75%, var(--color-glaze) 100%)",
        }}
        role="meter"
        aria-valuemin={0}
        aria-valuemax={MAX}
        aria-valuenow={Number(hf.toFixed(digits))}
        aria-label={label}
      >
        <span className="absolute inset-y-[-4px] w-px bg-ink" style={{ left: `${100 / MAX}%` }} title="1.0" />
        <span
          className="absolute top-1/2 motion-safe:transition-[left] motion-safe:duration-500 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-paper bg-ink shadow"
          style={{ left: `${pos}%` }}
        />
      </div>
      <div className="figure mt-1.5 flex justify-between text-[10px] text-ink-soft">
        <span>0</span>
        <span style={{ marginLeft: `${100 / MAX - 4}%` }}>1.0</span>
        <span className="ml-auto">{MAX}+</span>
      </div>
    </div>
  );
}
