"use client";

import type { KilnError } from "@kiln/shared";

import { errorKeys, useI18n } from "@/lib/i18n";
import { btnGhost } from "@/lib/ui";

/** An error as the user reads it: title, what happened, what to do. The raw message sits under Details. */
export function ErrorNotice({ error, onRetry }: { error: KilnError; onRetry?: () => void }) {
  const { t } = useI18n();
  const keys = errorKeys(error.code);
  const delayed = error.code === "DELIVERY_DELAYED";
  return (
    <div
      role="alert"
      className={`rounded-xl border p-4 ${delayed ? "border-amber/40 bg-amber-soft" : "border-danger/30 bg-danger-soft"}`}
    >
      <p className={`font-semibold ${delayed ? "text-amber" : "text-danger"}`}>{t(keys.title)}</p>
      <p className="mt-1 text-sm text-ink">{t(keys.body)}</p>
      <p className="mt-1 text-sm text-ink-soft">{t(keys.action)}</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {onRetry && (
          <button type="button" className={btnGhost} onClick={onRetry}>
            {t("common.retry")}
          </button>
        )}
        <details className="text-xs text-ink-soft">
          <summary className="cursor-pointer select-none">{t("common.details")}</summary>
          <code className="mt-2 block break-all rounded-lg bg-paper/70 p-2 font-mono">
            {error.code}: {error.message}
          </code>
        </details>
      </div>
    </div>
  );
}
