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
    `rounded-full px-3 py-1.5 text-sm font-semibold transition ${active ? "bg-ink text-paper" : "text-ink-soft hover:text-ink"}`;
  return (
    <nav className="flex items-center gap-1 max-sm:order-last max-sm:w-full">
      <Link href="/" className={tab(onPositions === false)}>
        {t("nav.borrow")}
      </Link>
      <Link href="/positions" className={tab(onPositions === true)}>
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

/** The top bar: only Borrow and Positions (spec 3.2), the language switch, the wallet. */
export function Header() {
  const { lang, setLang, t } = useI18n();
  return (
    <>
    {USE_TX_STUB && <p className="bg-ink px-4 py-2 text-center text-sm text-paper">{t("wallet.preview")}</p>}
    <header className="relative z-10 mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-3 px-5 py-4 sm:py-5">
      <div className="contents sm:flex sm:items-center sm:gap-6">
        <Link href="/" className="group flex items-center gap-2" aria-label="Kiln">
          <span className="relative grid h-8 w-8 place-items-center rounded-[10px] bg-ink">
            <span className="absolute bottom-1.5 h-2.5 w-4 rounded-t-full bg-ember transition-all group-hover:h-3.5" />
          </span>
          <span className="font-display text-2xl tracking-tight max-sm:hidden">Kiln</span>
        </Link>
        <Suspense fallback={<NavLinks onPositions={null} />}>
          <NavTabs />
        </Suspense>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setLang(lang === "en" ? "zh" : "en")}
          className="rounded-full border border-line px-3 py-1.5 text-xs font-semibold text-ink-soft hover:border-ink hover:text-ink"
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
