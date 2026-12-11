"use client";

import { useI18n, type MessageKey } from "@/lib/i18n";

const STEPS: MessageKey[] = ["steps.intent", "steps.compare", "steps.risk", "steps.review", "steps.progress"];

/** Where the user is in the borrow flow. */
export function Steps({ current }: { current: number }) {
  const { t } = useI18n();
  return (
    <ol className="mb-8 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.12em]" aria-label="Steps">
      {STEPS.map((key, i) => {
        const state = i < current ? "done" : i === current ? "now" : "next";
        return (
          <li key={key} className="flex items-center gap-2" aria-current={state === "now" ? "step" : undefined}>
            <span
              className={`grid h-6 w-6 place-items-center rounded-full border text-[11px] ${
                state === "done"
                  ? "border-ink bg-ink text-paper"
                  : state === "now"
                    ? "border-ember bg-ember text-paper"
                    : "border-line text-ink-soft"
              }`}
            >
              {i + 1}
            </span>
            <span className={`hidden sm:inline ${state === "next" ? "text-ink-soft/70" : "text-ink"}`}>{t(key)}</span>
            {i < STEPS.length - 1 && <span className="h-px w-4 bg-line sm:w-8" />}
          </li>
        );
      })}
    </ol>
  );
}
