"use client";

import { useI18n } from "@/lib/i18n";

export function Footer() {
  const { t } = useI18n();
  return (
    <footer className="shell">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-t border-ink/15 py-inset text-caption text-muted">
        <span>{t("footer.testnet")}</span>
        <span>{t("footer.beta")}</span>
      </div>
    </footer>
  );
}
