"use client";

import { explorerTxUrl, fromBaseUnits, type KilnError, type Position } from "@kiln/shared";
import Link from "next/link";
import { useEffect, useState } from "react";

import { ConnectWallet } from "@/components/connect-wallet";
import { ErrorNotice } from "@/components/error-notice";
import { HealthGauge } from "@/components/health-gauge";
import { Modal } from "@/components/modal";
import { shortAddress } from "@/lib/cardano";
import { toKilnError } from "@/lib/errors";
import { formatAda, formatUsd } from "@/lib/fees";
import { useI18n } from "@/lib/i18n";
import { solver } from "@/lib/solver-client";
import { badge, type BadgeTone, btnGhost, btnPrimary, h1, label } from "@/lib/ui";
import { useWallet } from "@/lib/wallet";

const STATUS_TONE: Record<Position["status"], BadgeTone> = { active: "cobalt", refunded: "muted", closed: "ink" };

export default function PositionsPage() {
  const { t } = useI18n();
  const { connected } = useWallet();
  const [positions, setPositions] = useState<Position[]>();
  const [mock, setMock] = useState(false);
  const [error, setError] = useState<KilnError>();
  const [repayOpen, setRepayOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const owner = connected?.address;

  useEffect(() => {
    if (!owner) return;
    let alive = true;
    const poll = () => Promise.all([solver.getPositions(owner), solver.health().catch(() => undefined)]).then(
      ([p, health]) => {
        if (!alive) return;
        setPositions(p);
        setMock(health?.mock === true);
        setError(undefined);
      },
      (err) => alive && setError(toKilnError(err)),
    ).finally(() => {
      if (alive) timer = setTimeout(poll, 5000);
    });
    let timer: ReturnType<typeof setTimeout>;
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [owner, attempt]);

  return (
    <div className="stagger">
      <div className="page-heading">
        <h1 className={h1}>{t("positions.title")}</h1>
        {owner && <p className="font-mono text-xs text-ink-soft">{shortAddress(owner, 10)}</p>}
      </div>

      {!owner && (
        <div className="tile mt-section flex flex-col items-center gap-4 p-10 text-center">
          <p className="text-ink-soft">{t("positions.connect")}</p>
          <ConnectWallet />
        </div>
      )}

      {owner && error && (
        <div className="mt-section">
          <ErrorNotice error={error} onRetry={() => setAttempt((n) => n + 1)} />
        </div>
      )}

      {owner && !error && positions === undefined && <div className="tile mt-section h-56 animate-pulse" />}

      {owner && positions?.length === 0 && (
        <div className="tile mt-section flex flex-col items-center gap-4 p-10 text-center">
          <p className="font-display text-2xl">{t("positions.empty")}</p>
          <Link href="/" className={btnPrimary}>
            {t("positions.borrowCta")} →
          </Link>
        </div>
      )}

      {mock && positions && positions.length > 0 && positions.every((p) => p.ownerAddress !== owner) && (
        <p className="mt-6 text-sm text-ink-soft">{t("positions.sample")}</p>
      )}

      <div className="mt-section grid gap-gutter md:grid-cols-2">
        {positions?.map((p) => (
          <article key={p.orderId} className="tile flex flex-col gap-group p-panel">
            <div className="flex items-center justify-between gap-3">
              <span className="font-mono text-xs text-ink-soft" title={p.orderId}>
                {shortAddress(p.orderId, 8)}
              </span>
              <span className={badge(STATUS_TONE[p.status])}>{t(`positions.status.${p.status}`)}</span>
            </div>
            <dl className="grid grid-cols-2 gap-4 wrap-anywhere">
              <div>
                <dt className={label}>{t("positions.collateral")}</dt>
                <dd className="figure mt-1 text-base sm:text-xl">{formatAda(Number(fromBaseUnits(p.collateralLovelace)), 6)}</dd>
              </div>
              <div>
                <dt className={label}>{t("positions.borrowed")}</dt>
                <dd className="figure mt-1 text-base sm:text-xl">
                  {formatUsd(Number(fromBaseUnits(p.borrowAmount)))} <span className="text-xs">{p.borrowAsset}</span>
                </dd>
              </div>
              <div>
                <dt className={label}>{t("positions.liq")}</dt>
                <dd className="figure mt-1 text-cinnabar">${p.liquidationPriceUsd.toFixed(4)}</dd>
              </div>
              <div>
                <dt className={label}>{t("risk.price")}</dt>
                <dd className="figure mt-1 flex flex-wrap items-center gap-2">
                  ${p.adaUsdPrice.toFixed(4)} <span className={badge("muted")}>{t("risk.simulated")}</span>
                </dd>
              </div>
            </dl>
            <HealthGauge hf={p.healthFactor} label={t("positions.hf")} />
            {p.topUpTxHash && <a href={explorerTxUrl("cardano-preprod", p.topUpTxHash)}
              target="_blank" rel="noopener noreferrer" className="rounded-xl bg-cobalt-soft p-3 text-sm font-semibold text-cobalt">
              {t("protect.confirmed")} · {shortAddress(p.topUpTxHash)} ↗
            </a>}
            {p.priceDrop && p.ownerAddress === owner && p.status === "active" && (
              <Link href={`/simulate/${p.orderId}`} className={btnPrimary}>
                {t(p.priceDrop.state === "running" ? "drop.track" : p.topUpTxHash ? "drop.replay" : "drop.open")} →
              </Link>
            )}
            <button
              type="button"
              className={`${btnGhost} self-start`}
              disabled={p.status !== "active"}
              onClick={() => setRepayOpen(true)}
            >
              {t("positions.repay")} <span className={badge("muted")}>{t("positions.simulated")}</span>
            </button>
          </article>
        ))}
      </div>

      <Modal open={repayOpen} onClose={() => setRepayOpen(false)} title={t("positions.repayTitle")}>
        <p className="leading-relaxed text-ink-soft">{t("positions.repayBody")}</p>
        <div className="mt-6 flex justify-end">
          <button type="button" className={btnPrimary} onClick={() => setRepayOpen(false)}>
            {t("positions.close")}
          </button>
        </div>
      </Modal>
    </div>
  );
}
