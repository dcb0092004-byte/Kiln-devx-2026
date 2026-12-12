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
    `inline-flex min-h-10 items-center rounded-full px-4 text-sm font-semibold transition sm:px-5 ${
      active ? "bg-ink text-action" : "text-ink-soft hover:bg-ink/5 hover:text-ink"
    }`;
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
      <img src="/brand-mark.png" alt="" width={38} height={46} className="block h-10 w-auto" />
    </Link>
  );
}

/** The top bar: testnet banner, Borrow and Positions, language, wallet. */
export function Header() {
  const { lang, setLang, t } = useI18n();
  return (
    <>
      <div className="relative z-10 bg-ink/5 px-4 py-1 text-center text-caption text-ink-soft">
        {t(USE_TX_STUB ? "wallet.preview" : "banner.testnet")}
      </div>
      <header className="shell flex flex-wrap items-center justify-between gap-3 border-b border-ink/15 py-bar">
        <div className="contents sm:flex sm:items-center sm:gap-6">
          <Brand />
          <Suspense fallback={<NavLinks onPositions={null} />}>
            <NavTabs />
          </Suspense>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-3 hidden items-center gap-2 text-caption font-medium text-ink-soft lg:inline-flex">
            <span className="h-2 w-2 rounded-full bg-[#7ea3d1]" aria-hidden />
            {t("header.network")}
          </span>
          <button
            type="button"
            onClick={() => setLang(lang === "en" ? "zh" : "en")}
            className="header-control"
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
