// Shared class names, so the pages stay consistent.

export const btn =
  "inline-flex min-h-control items-center justify-center text-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cobalt disabled:cursor-not-allowed disabled:opacity-60";
export const btnPrimary = `${btn} bg-ink text-paper hover:bg-cobalt active:translate-y-px`;
export const btnGhost = `${btn} border border-line/70 bg-transparent text-ink hover:border-ink`;
export const input =
  "w-full rounded-xl border border-line/70 bg-transparent min-h-control px-3 py-2 text-ink outline-none transition " +
  "placeholder:text-ink-soft/60 focus:border-cobalt focus:ring-4 focus:ring-cobalt/15";
export const label = "text-caption font-medium text-ink-soft";
export const h1 = "font-display text-page font-normal tracking-tight text-balance";

export const badgeTone = {
  ink: "border-ink/15 bg-ink/5 text-ink",
  cobalt: "border-cobalt/25 bg-cobalt-soft text-cobalt",
  cinnabar: "border-cinnabar/30 bg-cinnabar-soft text-cinnabar",
  danger: "border-danger/30 bg-danger-soft text-danger",
  muted: "border-line bg-bone text-ink-soft",
} as const;
export type BadgeTone = keyof typeof badgeTone;
export const badge = (tone: BadgeTone) =>
  `inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-1 font-sans text-xs font-medium ${badgeTone[tone]}`;
