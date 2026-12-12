"use client";

import { explorerTxUrl, fromBaseUnits, type OrderView, type PriceDrop } from "@kiln/shared";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";

import { ConnectWallet } from "@/components/connect-wallet";
import { HealthGauge } from "@/components/health-gauge";
import { Modal } from "@/components/modal";
import { shortAddress } from "@/lib/cardano";
import { formatAda, formatUsd } from "@/lib/fees";
import { useI18n } from "@/lib/i18n";
import { healthFactor } from "@/lib/risk";
import { solver } from "@/lib/solver-client";
import { badge, btnGhost, btnPrimary, h1, label } from "@/lib/ui";
import { useWallet } from "@/lib/wallet";

export function Simulation() {
  const { orderId } = useParams<{ orderId: string }>();
  const { t } = useI18n();
  return <div className="stagger">
    <div className="flex items-center justify-between gap-2 text-sm text-ink-soft">
      <Link className="font-semibold hover:text-cobalt" href="/positions">← {t("positions.title")}</Link>
      <span className="figure text-xs">{t("progress.order")} {shortAddress(orderId, 8)}</span>
    </div>
    <h1 className={`${h1} mt-section`}>{t("drop.title")}</h1>
    <p className="mt-2 text-sm text-ink-soft">{t("drop.intro")}</p>
    {/^[a-f0-9]{64}$/.test(orderId)
      ? <LiveOrder key={orderId} id={orderId} />
      : <p role="alert" className="tile mt-6 p-6">{t("drop.invalid")}</p>}
  </div>;
}

function LiveOrder({ id }: { id: string }) {
  const { t } = useI18n();
  const [order, setOrder] = useState<OrderView>();
  const [offline, setOffline] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await solver.getOrder(id);
        if (!alive) return;
        if (next.id !== id) throw new Error();
        setOrder(next);
        setOffline(false);
        if (next.priceDrop?.state === "confirmed" || next.priceDrop?.state === "expired") return;
      } catch {
        if (alive) setOffline(true);
      }
      if (alive) timer = setTimeout(poll, 3000);
    };
    void poll();
    return () => { alive = false; clearTimeout(timer); };
  }, [id, refresh]);

  if (!order?.priceDrop) return <p className="tile mt-6 p-6" role="status">
    {t(offline ? "common.solverOffline" : order ? "drop.unavailable" : "common.loading")}
  </p>;
  return <Scenario order={order} demo={order.priceDrop} offline={offline} refresh={accepted => {
    if (accepted) setOrder(current => current?.priceDrop?.state === "ready"
      ? { ...current, priceDrop: { ...current.priceDrop, state: "running" } } : current);
    setRefresh(n => n + 1);
  }} />;
}

function Scenario({ order, demo, offline, refresh }: {
  order: OrderView; demo: PriceDrop; offline: boolean; refresh: (accepted: boolean) => void;
}) {
  const { lang, t } = useI18n();
  const { connected } = useWallet();
  const [confirm, setConfirm] = useState(false);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const loan = Number(fromBaseUnits(order.terms.borrowAmount));
  const reserve = formatAda(Number(fromBaseUnits(demo.reserveLovelace)), 6);
  const mine = connected?.address === order.terms.ownerAddress && !connected?.demo && connected?.networkId === 0;
  const canRun = mine && !offline && demo.state === "ready" && !sending;
  const state = demo.state;
  const finished = state === "confirmed";
  const running = state === "running";

  async function submit() {
    if (!canRun || Date.now() >= demo.expiresAt) return;
    setSending(true);
    setFailed(false);
    try {
      const result = await solver.priceDrop(order.id, order.terms.ownerAddress, demo);
      if (result.ok !== true) throw new Error();
      refresh(true);
    } catch {
      setFailed(true);
      refresh(false);
    } finally {
      setSending(false);
      setConfirm(false);
    }
  }

  return <>
    <div className="mt-section grid items-start gap-gutter lg:grid-cols-[1.45fr_1fr]">
      <Preview key={state} demo={demo} loan={loan} collateral={order.terms.collateralLovelace} />
      <section className="tile space-y-group p-panel">
        <div className="flex flex-wrap items-center gap-2">
          <span className={badge(finished ? "cobalt" : "muted")}>{t("drop.chain")}</span>
          <span className="figure text-sm">{fromBaseUnits(order.terms.borrowAmount)} USDC</span>
        </div>
        <div>
          <h2 className={label}>{t("drop.reserve")}</h2>
          <p className="figure mt-2 break-words text-2xl text-cobalt">{reserve}</p>
        </div>
        <dl className="space-y-3 border-y border-line py-4 text-sm">
          <div className="flex flex-wrap justify-between gap-2"><dt>{t("drop.trigger")}</dt><dd className="font-semibold">{t("drop.when")}</dd></div>
          <div className="flex flex-wrap justify-between gap-2"><dt>{t("drop.expires")}</dt>
            <dd title={new Date(demo.expiresAt).toLocaleString()} className="figure">{new Date(demo.expiresAt).toLocaleTimeString(lang === "zh" ? "zh-CN" : "en-GB", {hour12: false, month: "short", day: "numeric"})}</dd>
          </div>
        </dl>
        <div role="status" className="space-y-2">
          <p className={`font-semibold ${finished ? "text-cobalt" : ""}`}>
            {running && <span className="mr-3 inline-block size-2 motion-safe:animate-pulse rounded-full bg-cobalt" />}
            {t(`drop.${state}`)}
          </p>
          <p className="text-sm leading-relaxed text-ink-soft">{finished ? t("drop.done", { amount: reserve }) :
            running ? t("drop.waiting") : state !== "ready" ? t("drop.closed") : mine ? t("drop.onchain") : t("drop.wrong")}</p>
        </div>
        {offline && <p role="alert" className="text-sm text-danger">{t("common.solverOffline")}</p>}
        {failed && state === "ready" && <p role="alert" className="text-sm text-danger">{t("drop.error")}</p>}
        {finished && demo.topUpTxHash && <a className={`${btnPrimary} w-full`}
          href={explorerTxUrl("cardano-preprod", demo.topUpTxHash)} target="_blank" rel="noreferrer">
          {t("progress.viewTx")} ↗</a>}
        {state === "ready" && (!connected ? <ConnectWallet /> :
          <button type="button" className={`${btnPrimary} w-full`} disabled={!canRun}
            onClick={() => setConfirm(true)}>{t("drop.live")} →</button>)}
      </section>
    </div>
    <Modal open={confirm && state === "ready"} onClose={() => setConfirm(false)} title={t("drop.confirm")}>
      <p className="leading-relaxed">{t("drop.warning", { amount: reserve, price: formatUsd(demo.stressPrice) })}</p>
      <p className="figure mt-3 break-all text-xs text-ink-soft">{order.id}</p>
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <button type="button" className={btnGhost} disabled={sending} onClick={() => setConfirm(false)}>{t("drop.cancel")}</button>
        <button type="button" className={btnPrimary} disabled={!canRun} onClick={() => void submit()}>
          {t(sending ? "drop.requested" : "drop.submit")}</button>
      </div>
    </Modal>
  </>;
}

function Preview({ demo, loan, collateral }: { demo: PriceDrop; loan: number; collateral: string }) {
  const { t } = useI18n();
  const [step, setStep] = useState(demo.state === "running" ? 1 : demo.state === "confirmed" ? 2 : 0);
  const [play, setPlay] = useState(0);
  useEffect(() => {
    if (!play) return;
    const dip = setTimeout(() => setStep(1), 900);
    const recover = setTimeout(() => setStep(2), 3000);
    return () => { clearTimeout(dip); clearTimeout(recover); };
  }, [play]);
  const start = Number(fromBaseUnits(collateral));
  const end = Number(fromBaseUnits(BigInt(collateral) + BigInt(demo.reserveLovelace)));
  const stages = [
    { name: "drop.start", price: demo.basePrice, amount: start },
    { name: "drop.dip", price: demo.stressPrice, amount: start },
    { name: "drop.recover", price: demo.stressPrice, amount: end },
  ] as const;
  const selected = stages[step];
  const hf = healthFactor(selected.amount, selected.price, loan);
  return <section className="tile space-y-group p-panel">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className={badge("muted")}>{t("drop.simulated")}</span>
      <button className={btnGhost} type="button" onClick={() => { setStep(0); setPlay(x => x + 1); }}>
        <span aria-hidden>▶</span> {t(step || play ? "drop.again" : "drop.play")}
      </button>
    </div>
    <div className="grid grid-cols-3 gap-2">
      {stages.map(({ name, price, amount }, i) => {
        const value = healthFactor(amount, price, loan);
        const active = i === step;
        const tone = value < 1 ? "border-danger/50 bg-danger-soft text-danger" : "border-cobalt/50 bg-cobalt-soft text-cobalt";
        return <button key={name} type="button" aria-pressed={active} onClick={() => { setPlay(0); setStep(i); }}
          className={`flex min-w-0 flex-col justify-between gap-3 rounded-xl wrap-anywhere border px-2 py-3 text-left transition sm:p-4 ${active ? tone : "border-line text-ink-soft hover:border-ink"}`}>
          <span className="text-xs font-semibold sm:text-sm">{t(name)}</span>
          <span className="figure text-sm font-medium sm:text-2xl">{value.toFixed(i === 2 ? 2 : 3)}</span>
        </button>;
      })}
    </div>
    <dl className="flex flex-wrap justify-between gap-4">
      <div><dt className={label}>{t("drop.price")}</dt>
        <dd className="figure mt-1 text-xl">{formatUsd(selected.price)}</dd></div>
      <div><dt className={label}>{t("positions.collateral")}</dt>
        <dd className="figure mt-1 text-xl">{formatAda(selected.amount, 6)}</dd></div>
    </dl>
    <HealthGauge label={t("positions.hf")} hf={hf} />
    <div className="border-t border-line pt-4" aria-live="polite">
      <p className="min-h-12 text-sm leading-relaxed">{t(step === 0 ? "drop.initial" : step === 1 ? "drop.below" : hf < 1 ? "drop.low" : "drop.above")}</p>
      <p className="mt-2 text-xs text-ink-soft">{t("drop.safe")}</p>
    </div>
  </section>;
}
