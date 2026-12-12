"use client";

import { KilnError } from "@kiln/shared";
import { useState } from "react";

import { ErrorNotice } from "@/components/error-notice";
import { Modal } from "@/components/modal";
import { shortAddress } from "@/lib/cardano";
import { formatAda } from "@/lib/fees";
import { useI18n } from "@/lib/i18n";
import { badge, btnGhost, btnPrimary } from "@/lib/ui";
import { useWallet } from "@/lib/wallet";

const WALLET_LINKS = [
  { name: "Lace", url: "https://www.lace.io" },
  { name: "Eternl", url: "https://eternl.io" },
];

export function ConnectWallet({ compact = false, block = false }: { compact?: boolean; block?: boolean }) {
  const { t } = useI18n();
  const w = useWallet();
  const [open, setOpen] = useState(false);

  if (w.connected) {
    const c = w.connected;
    const balance =
      c.lovelace === undefined
        ? undefined
        : `${(Number(c.lovelace) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 })} tADA`;
    return (
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={
            compact
              ? "inline-flex items-center gap-1.5 sm:gap-2.5 rounded-full border border-[rgb(245_247_251/0.22)] bg-[#31557c] py-1.5 pl-2 pr-2 text-[13px]"
              : "flex items-center gap-2 rounded-full border border-line bg-paper py-2 pl-2 pr-3 text-sm hover:border-ink"
          }
          title={c.address}
        >
          {compact ? (
            <span
              aria-hidden
              className="box-border h-[26px] w-[26px] shrink-0 rounded-full border-2 border-[#182a46] bg-[conic-gradient(from_200deg,#f5f7fb,#7ea3d1,#1d4e89,#f5f7fb)]"
            />
          ) : c.icon ? (
            // eslint-disable-next-line @next/next/no-img-element -- a wallet's data: URI icon
            <img src={c.icon} alt="" className="h-5 w-5 rounded" />
          ) : (
            <span className="grid h-5 w-5 place-items-center rounded bg-ink text-[10px] font-medium text-paper">D</span>
          )}
          <span className={compact ? "font-mono text-xs sm:text-[13px] tracking-[0.02em] text-[#f5f7fb]" : "font-mono text-xs"}>
            {shortAddress(c.address, compact ? 5 : 6)}
          </span>
          {compact && balance !== undefined && (
            <span className="hidden rounded-full bg-[rgb(24_42_70/0.55)] md:inline px-2.5 py-1 font-semibold tabular-nums text-[#f5f7fb]">
              {balance}
            </span>
          )}
          {c.demo && <span className={compact ? "pr-1 text-[11px] font-medium text-[#d5e0ee]" : badge("muted")}>demo</span>}
        </button>
        <Modal open={open} onClose={() => setOpen(false)} title={c.name}>
          <p className="break-all font-mono text-xs text-ink-soft">{c.address}</p>
          {c.lovelace !== undefined && (
            <p className="mt-3 text-sm">
              {t("wallet.balance")}: <span className="figure">{formatAda(Number(c.lovelace) / 1e6)}</span>
            </p>
          )}
          <p className={`mt-3 text-sm ${c.networkId === 1 ? "text-danger" : "text-ink-soft"}`}>
            {c.networkId === 1 ? t("wallet.wrongNetwork") : c.demo ? t("wallet.demoNote") : t("wallet.preprodHint")}
          </p>
          <div className="mt-6 flex justify-end gap-2">
            <button type="button" className={btnGhost} onClick={() => setOpen(false)}>
              {t("positions.close")}
            </button>
            <button
              type="button"
              className={btnPrimary}
              onClick={() => {
                w.disconnect();
                setOpen(false);
              }}
            >
              {t("wallet.disconnect")}
            </button>
          </div>
        </Modal>
      </div>
    );
  }

  const none = w.wallets.length === 0;
  return (
    <>
      <button
        type="button"
        className={
          compact
            ? "inline-flex min-h-10 items-center justify-center rounded-full border border-[rgb(245_247_251/0.35)] bg-transparent px-3 py-2 sm:px-[18px] text-sm font-medium text-[#f5f7fb] transition hover:border-[#f5f7fb] disabled:cursor-not-allowed disabled:opacity-60"
            : block
              ? "w-full rounded-full bg-[#1d4e89] py-3 font-semibold text-white hover:bg-[#163c68] disabled:opacity-60"
              : btnPrimary
        }
        onClick={() => setOpen(true)}
        disabled={w.connecting}
      >
        {w.connecting ? t("wallet.connecting") : t("wallet.connect")}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={t("wallet.choose")}>
        <div className="space-y-2">
          {w.wallets.map((x) => (
            <button
              key={x.id}
              type="button"
              className="flex w-full items-center gap-3 rounded-xl border border-line bg-paper px-4 py-3 text-left hover:border-ink"
              onClick={async () => {
                await w.connect(x.id);
                setOpen(false);
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- a wallet's data: URI icon */}
              <img src={x.icon} alt="" className="h-7 w-7 rounded" />
              <span className="font-medium">{x.name}</span>
            </button>
          ))}
          {none && <ErrorNotice error={new KilnError("WALLET_NOT_INSTALLED", "window.cardano has no CIP-30 wallet")} />}
          {none && (
            <p className="text-sm text-ink-soft">
              {t("wallet.install")}{" "}
              {WALLET_LINKS.map((l, i) => (
                <span key={l.name}>
                  {i > 0 && " · "}
                  <a className="font-medium text-cobalt underline underline-offset-4" href={l.url} target="_blank" rel="noreferrer">
                    {l.name}
                  </a>
                </span>
              ))}
            </p>
          )}
          {w.demoAvailable && (
            <button
              type="button"
              className="flex w-full items-center gap-3 rounded-xl border border-line bg-paper px-4 py-3 text-left hover:border-ink"
              onClick={() => {
                w.connectDemo();
                setOpen(false);
              }}
            >
              <span className="grid h-7 w-7 place-items-center rounded bg-ink text-xs font-medium text-paper">D</span>
              <span>
                <span className="block font-medium">{t("wallet.demo")}</span>
                <span className="block text-xs text-ink-soft">{t("wallet.demoNote")}</span>
              </span>
            </button>
          )}
          <p className="pt-2 text-xs text-ink-soft">{t("wallet.preprodHint")}</p>
        </div>
      </Modal>
      {w.error && !open && (
        <div className="fixed bottom-4 right-4 z-50 w-[min(92vw,26rem)]">
          <ErrorNotice error={w.error} onRetry={() => setOpen(true)} />
        </div>
      )}
    </>
  );
}
