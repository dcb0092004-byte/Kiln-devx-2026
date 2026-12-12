"use client";

import { fromBaseUnits, KilnError, type OrderView, type Stage } from "@kiln/shared";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";

import { ErrorNotice } from "@/components/error-notice";
import { Steps } from "@/components/steps";
import { shortAddress } from "@/lib/cardano";
import { toKilnError } from "@/lib/errors";
import { useI18n } from "@/lib/i18n";
import { solver } from "@/lib/solver-client";
import { badge, btnPrimary, h1 } from "@/lib/ui";

const POLL_MS = 3000;

/** Lock and borrow confirmed, and the funds delivered (or the delivery simulated). */
export function isComplete(order: OrderView): boolean {
  const [lock, borrow, deliver] = order.stages;
  return (
    lock?.state === "confirmed" &&
    borrow?.state === "confirmed" &&
    (deliver?.state === "confirmed" || deliver?.state === "simulated")
  );
}

export const hasFailed = (order: OrderView) => order.stages.some((s) => s.state === "failed");

function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function ProgressView() {
  const { t } = useI18n();
  const { orderId } = useParams<{ orderId: string }>();
  const [order, setOrder] = useState<OrderView>();
  const [error, setError] = useState<KilnError>();
  const [now, setNow] = useState<number>();

  // Poll GET /orders/:id every 3 s until the order completes or fails.
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let completedPolls = 0;
    const poll = async () => {
      try {
        const o = await solver.getOrder(orderId);
        if (!alive) return;
        setOrder(o);
        setError(undefined);
        if (hasFailed(o)) return;
        // A delivered grant appears on the next watcher scan.
        if (isComplete(o) && (o.priceDrop || ++completedPolls >= 10)) return;
      } catch (err) {
        if (!alive) return;
        const e = toKilnError(err);
        setError(e);
        if (e.code === "INVALID_REQUEST") return; // 404: no such order
      }
      timer = setTimeout(poll, POLL_MS);
    };
    void poll();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [orderId]);

  // A clock for "Elapsed m:ss", in the browser only.
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, []);

  const notFound = error?.code === "INVALID_REQUEST" && order === undefined;
  const done = order !== undefined && isComplete(order);

  return (
    <div className="stagger">
      <Steps current="progress" />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className={h1}>{t("progress.title")}</h1>
        <p className="font-mono text-xs text-ink-soft" title={orderId}>
          {t("progress.order")} {shortAddress(orderId, 10)}
        </p>
      </div>

      {notFound && <p className="tile mt-8 p-6 text-ink-soft">{t("progress.notFound", { id: shortAddress(orderId, 8) })}</p>}
      {error && !notFound && (
        <div className="mt-6">
          <ErrorNotice error={error} />
        </div>
      )}

      {order && (
        <ol className="relative mt-8 lg:mt-4 lg:space-y-3 compact:mt-2 compact:space-y-2 space-y-4">
          <span className="absolute bottom-8 left-[27px] top-8 w-px bg-line" aria-hidden />
          {order.stages.map((s) => (
            <StageRow key={s.name} stage={s} now={now} />
          ))}
        </ol>
      )}
      {!order && !error && <div className="tile mt-8 h-72 animate-pulse" />}

      {done && (
        <div className="tile mt-8 lg:mt-4 lg:py-4 compact:mt-2 compact:py-2 flex flex-wrap items-center justify-between gap-4 p-6">
          <div>
            <p className="font-display text-2xl font-normal text-ink">{t("progress.done")}</p>
            {order && <p className="text-sm text-ink-soft">
              {fromBaseUnits(order.terms.borrowAmount)} {t(order.terms.receiveChain === "cardano-preprod" ? "review.receiveCardano" : "review.receiveSepolia")}
              {" · "}<span className="figure" title={order.terms.receiveAddress}>{shortAddress(order.terms.receiveAddress)}</span>
            </p>}
          </div>
          {order?.priceDrop && <Link href={`/simulate/${order.id}`} className={btnPrimary}>
            {t(order.priceDrop.topUpTxHash ? "drop.replay" : "drop.open")} →
          </Link>}
          <Link href="/positions" className={btnPrimary}>
            {t("progress.positions")} →
          </Link>
        </div>
      )}
    </div>
  );
}

const DOT: Record<Stage["state"], string> = {
  pending: "border-line bg-paper",
  submitted: "border-cobalt bg-paper",
  confirmed: "border-cobalt bg-cobalt",
  failed: "border-cinnabar bg-cinnabar",
  simulated: "border-line bg-bone",
};

function StageRow({ stage, now }: { stage: Stage; now?: number }) {
  const { t } = useI18n();
  const stateTone = {
    pending: "muted",
    submitted: "cobalt",
    confirmed: "cobalt",
    failed: "cinnabar",
    simulated: "muted",
  } as const;
  const waiting = stage.state === "submitted";
  return (
    <li className="tile relative flex gap-5 p-5 sm:p-6 lg:py-4 compact:py-2.5">
      <span className={`relative z-10 mt-1 grid h-6 w-6 shrink-0 place-items-center rounded-full border-2 ${DOT[stage.state]}`}>
        {stage.state === "confirmed" && <span className="text-[11px] font-medium text-paper">✓</span>}
        {stage.state === "failed" && <span className="text-[11px] font-medium text-paper">!</span>}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-display text-xl">{t(`progress.stage.${stage.name}`)}</h2>
          <span className={badge(stateTone[stage.state])}>{t(`progress.state.${stage.state}`)}</span>
          {waiting && now !== undefined && (
            <span className="figure text-xs text-ink-soft">{t("progress.elapsed", { t: elapsed(now - stage.updatedAt) })}</span>
          )}
        </div>
        {stage.state === "simulated" && <p className="mt-2 text-sm text-ink-soft">{t("progress.simulatedNote")}</p>}
        {stage.txHash && stage.explorerUrl && (
          <a
            href={stage.explorerUrl}
            target="_blank"
            rel="noreferrer"
            className="mt-2 inline-flex items-center gap-1 font-mono text-xs text-cobalt underline decoration-cobalt/30 underline-offset-4 hover:decoration-cobalt"
          >
            {t("progress.viewTx")}: {shortAddress(stage.txHash, 8)} ↗
          </a>
        )}
        {stage.error && (
          <div className="mt-3">
            <ErrorNotice error={new KilnError(stage.error.code, stage.error.message)} />
          </div>
        )}
      </div>
    </li>
  );
}
