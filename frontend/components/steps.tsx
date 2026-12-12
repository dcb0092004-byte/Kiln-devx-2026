"use client";

import { useI18n } from "@/lib/i18n";

const STEPS = ["intent", "strategy", "compare", "risk", "review", "progress"] as const;

export function Steps({ current }: { current: typeof STEPS[number] }) {
  const { t } = useI18n();
  const index = STEPS.indexOf(current);
  return (
    <nav aria-label={t("steps.nav")} className="mb-section">
      <ol className="flex items-center justify-between">
        {STEPS.map((key, i) => {
          const state = i < index ? "done" : i === index ? "now" : "next";
          return (
            <li key={key} className="step" data-state={state}>
              <span aria-current={state === "now" ? "step" : undefined}
                className={`flex flex-col items-center gap-2 md:flex-row ${state === "now" ? "font-semibold text-ink" : "font-medium text-muted"}`}>
                <span className="step-index" aria-hidden>
                  {state === "done" ? <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="m3 8 3.5 3.5L13 5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg> : i + 1}
                </span>
                <span className="text-xs md:text-sm">{t(`steps.${key}`)}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
