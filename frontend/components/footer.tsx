"use client";

import { useI18n } from "@/lib/i18n";

export function Footer() {
  const { t } = useI18n();
  return (
    <footer className="relative z-10 mx-auto w-full max-w-[1160px] px-4 pb-8 sm:px-6 lg:pb-2.5 compact:pb-1">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-[rgb(245_247_251/0.14)] pt-5 lg:pt-2 compact:pt-1 text-[13px] text-[#a9bcd6]">
        <span>{t("footer.testnet")}</span>
        <span>{t("footer.beta")}</span>
      </div>
    </footer>
  );
}
