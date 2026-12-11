"use client";

import { useI18n } from "@/lib/i18n";
import { SOLVER_URL } from "@/lib/solver-client";

export function Footer() {
  const { t } = useI18n();
  return (
    <footer className="relative z-10 mx-auto w-full max-w-5xl px-5 py-10 text-xs text-ink-soft">
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-5">
        <span>{t("footer.testnet")}</span>
        <span className="font-mono">solver: {SOLVER_URL.replace(/^https?:\/\//, "")}</span>
      </div>
    </footer>
  );
}
