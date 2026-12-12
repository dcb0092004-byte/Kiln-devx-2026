"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";

import { ConnectWallet } from "@/components/connect-wallet";
import { USE_TX_STUB } from "@/lib/env";
import { useI18n } from "@/lib/i18n";

function NavLinks({ onPositions }: { onPositions: boolean | null }) {
  const { t } = useI18n();
  const tab = (active: boolean) =>
    active
      ? "rounded-full bg-[#f5f7fb] px-4 py-[11px] lg:py-2 text-[15px] font-semibold text-[#1d4e89] sm:px-[22px]"
      : "rounded-full px-3 py-[11px] lg:py-2 text-[15px] font-medium text-[#c3d1e6] hover:text-[#f5f7fb] sm:px-[18px]";
  return (
    <nav aria-label="Main" className="flex items-center gap-2 max-sm:order-last max-sm:w-full">
      <Link href="/" className={tab(onPositions === false)} aria-current={onPositions === false ? "page" : undefined}>
        {t("nav.borrow")}
      </Link>
      <Link href="/positions" className={tab(onPositions === true)} aria-current={onPositions === true ? "page" : undefined}>
        {t("nav.positions")}
      </Link>
    </nav>
  );
}

/** The path is request-time data on dynamic routes: read it inside Suspense. */
function NavTabs() {
  const path = usePathname();
  return <NavLinks onPositions={path.startsWith("/positions")} />;
}

/** Porcelain mark from the amount-page design, one size, left of Borrow. */
function Brand() {
  return (
    <Link href="/" className="block shrink-0 leading-none" aria-label="Kiln">
      {/* eslint-disable-next-line @next/next/no-img-element -- fixed-size porcelain mark */}
      <img src="/brand-mark.png" alt="" width={38} height={46} className="block h-[46px] w-[38px] lg:h-9 lg:w-auto" />
    </Link>
  );
}

/** The top bar: testnet banner, Borrow and Positions, language, wallet. */
export function Header() {
  const { lang, setLang, t } = useI18n();
  return (
    <>
      <div className="relative z-10 border-b border-[rgb(245_247_251/0.1)] bg-[rgb(245_247_251/0.05)] px-4 py-[9px] lg:py-1 text-center text-[13px] font-medium leading-snug text-[#a9bcd6] sm:px-6">
        {t(USE_TX_STUB ? "wallet.preview" : "banner.testnet")}
      </div>
      <header className="relative z-10 mx-auto flex w-full max-w-[1160px] flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6 sm:py-5 lg:py-2 compact:py-1">
        <div className="contents sm:flex sm:items-center sm:gap-7">
          <Brand />
          <Suspense fallback={<NavLinks onPositions={null} />}>
            <NavTabs />
          </Suspense>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="hidden items-center gap-2 whitespace-nowrap lg:inline-flex rounded-full border border-[rgb(245_247_251/0.16)] bg-[rgb(245_247_251/0.05)] px-3.5 py-[9px] text-[13px] font-medium text-[#e1e8f3]">
            <span className="h-2 w-2 rounded-full bg-[#7ea3d1]" aria-hidden />
            {t("header.network")}
          </span>
          <button
            type="button"
            onClick={() => setLang(lang === "en" ? "zh" : "en")}
            className="min-h-10 whitespace-nowrap rounded-full border border-[rgb(245_247_251/0.35)] bg-transparent px-3 py-[9px] sm:px-[18px] text-sm font-medium text-[#f5f7fb]"
            aria-label="Switch language"
          >
            {lang === "en" ? "中文" : "EN"}
          </button>
          <ConnectWallet compact />
        </div>
      </header>
    </>
  );
}
