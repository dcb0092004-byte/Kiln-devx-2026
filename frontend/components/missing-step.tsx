"use client";

import Link from "next/link";

import { useI18n } from "@/lib/i18n";
import { btnPrimary } from "@/lib/ui";

/** Shown when a page is opened before the steps it depends on. */
export function MissingStep() {
  const { t } = useI18n();
  return (
    <div className="tile p-8 text-center">
      <p className="text-ink-soft">{t("common.missingStep")}</p>
      <Link href="/" className={`${btnPrimary} mt-5`}>
        {t("common.startOver")}
      </Link>
    </div>
  );
}
