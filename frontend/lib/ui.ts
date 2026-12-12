// Shared class names, so the pages stay consistent.

export const btn =
  "inline-flex items-center justify-center gap-2 rounded-full px-5 py-2.5 text-sm font-semibold transition " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ember disabled:cursor-not-allowed disabled:opacity-40";
export const btnPrimary = `${btn} bg-ink text-paper hover:bg-ember active:translate-y-px`;
export const btnGhost = `${btn} border border-line bg-paper text-ink hover:border-ink`;
export const input =
  "w-full rounded-xl border border-line bg-paper px-4 py-3 text-ink outline-none transition " +
  "placeholder:text-ink-soft/60 focus:border-ink focus:ring-4 focus:ring-ember/15";
export const label = "text-xs font-semibold uppercase tracking-[0.14em] text-ink-soft";
export const h1 = "font-display text-4xl leading-[1.05] tracking-tight sm:text-5xl";

export const badgeTone = {
  ink: "border-ink/20 bg-ink/5 text-ink",
  ember: "border-ember/30 bg-ember-soft text-clay",
  glaze: "border-glaze/30 bg-glaze-soft text-glaze",
  amber: "border-amber/30 bg-amber-soft text-amber",
  danger: "border-danger/30 bg-danger-soft text-danger",
  muted: "border-line bg-bone text-ink-soft",
} as const;
export type BadgeTone = keyof typeof badgeTone;
export const badge = (tone: BadgeTone) =>
  `inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider ${badgeTone[tone]}`;
