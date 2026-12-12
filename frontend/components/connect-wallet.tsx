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

export function ConnectWallet({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const w = useWallet();
  const [open, setOpen] = useState(false);

  if (w.connected) {
    const c = w.connected;
    return (
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex items-center gap-2 rounded-full border border-line bg-paper py-1.5 pl-2 pr-3 text-sm hover:border-ink"
          title={c.address}
        >
          {c.icon ? (
            // eslint-disable-next-line @next/next/no-img-element -- a wallet's data: URI icon
            <img src={c.icon} alt="" className="h-5 w-5 rounded" />
          ) : (
            <span className="grid h-5 w-5 place-items-center rounded bg-ember text-[10px] font-bold text-paper">D</span>
          )}
          <span className="font-mono text-xs">{shortAddress(c.address, 6)}</span>
          {c.demo && <span className={badge("ember")}>demo</span>}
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
      <button type="button" className={compact ? btnGhost : btnPrimary} onClick={() => setOpen(true)} disabled={w.connecting}>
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
              <span className="font-semibold">{x.name}</span>
            </button>
          ))}
          {none && <ErrorNotice error={new KilnError("WALLET_NOT_INSTALLED", "window.cardano has no CIP-30 wallet")} />}
          {none && (
            <p className="text-sm text-ink-soft">
              {t("wallet.install")}{" "}
              {WALLET_LINKS.map((l, i) => (
                <span key={l.name}>
                  {i > 0 && " · "}
                  <a className="font-semibold text-clay underline underline-offset-2" href={l.url} target="_blank" rel="noreferrer">
                    {l.name}
                  </a>
                </span>
              ))}
            </p>
          )}
          {w.demoAvailable && (
            <button
              type="button"
              className="flex w-full items-center gap-3 rounded-xl border border-dashed border-ember/50 bg-ember-soft/50 px-4 py-3 text-left hover:border-ember"
              onClick={() => {
                w.connectDemo();
                setOpen(false);
              }}
            >
              <span className="grid h-7 w-7 place-items-center rounded bg-ember text-xs font-bold text-paper">D</span>
              <span>
                <span className="block font-semibold">{t("wallet.demo")}</span>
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
