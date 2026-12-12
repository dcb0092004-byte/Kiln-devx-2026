"use client";

import { useI18n } from "@/lib/i18n";

const STEPS = ["intent", "strategy", "compare", "risk", "review", "progress"] as const;

export function Steps({ current, className = "mb-8" }: { current: typeof STEPS[number]; className?: string }) {
  const { t } = useI18n();
  const index = STEPS.indexOf(current);
  return (
    <nav aria-label={t("steps.nav")} className={`${className} lg:mb-4 compact:mb-2.5`}>
      <ol className="flex items-center justify-between md:justify-start">
        {STEPS.map((key, i) => {
          const state = i < index ? "done" : i === index ? "now" : "next";
          const circle =
            state === "next"
              ? "box-border border-[1.5px] border-[rgb(245_247_251/0.32)] text-[#a9bcd6]"
              : state === "now"
                ? "bg-[#f5f7fb] text-[#182a46] shadow-[0_0_0_4px_rgb(245_247_251/0.14)]"
                : "bg-[#f5f7fb] text-[#182a46]";
          const label = state === "next" ? "font-medium text-[#a9bcd6]" : "font-semibold text-[#f5f7fb]";
          return (
            <li key={key} className="flex items-center">
              {i > 0 && <span aria-hidden className="mx-2 hidden h-px w-5 bg-[rgb(245_247_251/0.22)] md:block lg:mx-3.5 lg:w-10" />}
              <span aria-current={state === "now" ? "step" : undefined} className="flex flex-col items-center gap-2 md:flex-row lg:gap-2.5">
                <span className={`grid h-[30px] w-[30px] place-items-center rounded-full text-[13px] ${circle}`}>{i + 1}</span>
                <span className={`text-[10px] min-[360px]:text-[11px] sm:text-[13px] lg:text-[15px] ${label}`}>{t(`steps.${key}`)}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
