"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Steps } from "@/components/steps";
import { profiles, terms, validateProposal, type PlanRequest } from "@/lib/agent";
import { ConnectWallet } from "@/components/connect-wallet";
import { formatAda } from "@/lib/fees";
import { type FlowState, useFlow } from "@/lib/flow";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { useBorrowOptions } from "@/lib/use-borrow-options";
import { orderFee, protectedMax, strategies, type Quote } from "@/lib/strategies";
import { btnPrimary } from "@/lib/ui";
import { useWallet } from "@/lib/wallet";

const how = [
  ["intent.how.plan", "agent.note", "M4 19v-6m8 6V5m8 14V9"],
  ["intent.how.lock", "intent.source", "M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"],
  ["intent.how.receive", "intent.how.receiveBody", "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"],
] as const;

const chains = ["ethereum-sepolia", "cardano-preprod"] as const;
const ada = (value: bigint) => formatAda(Number(value) / 1e6, 6);

function Choices<T extends string>({ name, title, hint, values, value, describe, change }: {
  name: string; title: string; hint?: string; values: readonly T[]; value: T;
  describe: (option: T) => string; change: (option: T) => void;
}) {
  return <div role="group" aria-labelledby={`${name}-label`}
    className="grid items-center gap-2 sm:grid-cols-[6rem_1fr] sm:gap-3">
    <span id={`${name}-label`} className="text-sm font-semibold">
      {title}
      {hint && <span className="ml-2 text-caption font-normal text-glaze-soft sm:ml-0 sm:block">{hint}</span>}
    </span>
    <div className={`grid grid-flow-col gap-1 rounded-xl bg-glaze-track p-1 ${name === "chain" ? "grid-cols-[2fr_3fr]" : "auto-cols-fr"}`}>
      {values.map(option => <label key={option}
        className={`relative grid min-h-11 sm:min-h-9 cursor-pointer place-items-center rounded-lg border px-1 text-center text-xs font-medium transition has-focus-visible:ring-2 has-focus-visible:ring-action sm:text-sm ${
          value === option ? "border-action/40 bg-white text-action shadow-sm" : "border-transparent text-glaze-soft hover:bg-white/60"
        }`}>
        <input type="radio" name={name} value={option} checked={value === option} onChange={() => change(option)}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-wait" />
        {describe(option)}
      </label>)}
    </div>
  </div>;
}

export function IntentForm() {
  const { t } = useI18n();
  const router = useRouter();
  const { flow, update } = useFlow();
  const borrowing = useBorrowOptions();
  const { connected, connectDemo, refreshBalance } = useWallet();
  const [touched, setTouched] = useState(false);
  const [planning, setPlanning] = useState(false);
  const activeRequest = useRef<AbortController | null>(null);
  // Leaving Amount while DeepSeek is working must not redirect the user later.
  useEffect(() => () => activeRequest.current?.abort(), []);
  const [notice, setNotice] = useState<MessageKey>();
  if (!borrowing.config) return <p role="status">{t(borrowing.offline ? "common.solverOffline" : "protect.wait")}</p>;
  const { config, chain, bridge, limit, clearLimit, demo, owner, funds, amount, cap, error, options, blocked } = borrowing;
  const preference = flow.riskPreference ?? "balanced";
  const walletMax = !cap || funds === undefined ? undefined :
    funds === null ? String(cap) : protectedMax(funds, config);
  const maximum = walletMax && Number(walletMax) > cap ? limit : walletMax;
  const overBridge = bridge && error === "intent.err.max";
  const showError = !!cap && !!error && (touched || overBridge);
  const walletLower = !!maximum && Number(maximum) < cap;
  let help = maximum && !demo ? t("intent.max", { max: maximum }) : t("intent.amountHelp", { max: cap });
  if (bridge && !walletLower) help = t("intent.bridgeLimit", { max: cap });
  if (touched && error) help = t(error, { max: cap });
  if (overBridge) help = t("intent.bridgeLimit", { max: cap });
  if (bridge && !cap) help = t(limit === undefined ? "intent.bridgeWait" : "intent.bridgeOff");
  const status = blocked ?? notice;

  function edit(patch: Partial<FlowState>) {
    if (patch.receiveChain && patch.receiveChain !== chain) clearLimit();
    setNotice(undefined);
    update({ ...patch, mode: undefined, quote: undefined, savedQuote: undefined, selectedMarketId: undefined, marketApr: undefined, riskAccepted: false });
  }

  async function plan() {
    setTouched(true);
    if (planning || blocked || error || !owner || funds === undefined) return;
    if (options.length) {
      router.push("/strategy");
      return;
    }
    if (demo && !connected) connectDemo();
    const controller = new AbortController();
    activeRequest.current = controller;
    setPlanning(true);
    edit({ amount, receiveChain: chain });
    const request: PlanRequest = {
      borrowUsdc: amount, receiveChain: chain, termPreference: flow.termPreference, riskPreference: preference,
    };
    try {
      const currentFunds = demo ? null : await refreshBalance();
      if (currentFunds === undefined) {
        setNotice("protect.unavailable");
        return;
      }
      const res = await fetch("/api/agent/plan", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request), signal: controller.signal });
      const proposal = res.ok ? validateProposal((await res.json()).proposal) : undefined;
      if (controller.signal.aborted) return;
      if (!proposal) throw new Error();
      const draft: Quote = { intent: { borrowUsdc: amount, receiveChain: chain }, proposal,
        owner, balance: currentFunds === null ? null : String(currentFunds), fee: String(orderFee(amount, config)), price: config.adaUsdPrice };
      if (!strategies(draft, config).length) {
        setNotice(strategies({ ...draft, balance: null }, config).length ? "intent.noFunds" : "intent.small");
        return;
      }
      update({ quote: draft, mode: "protected" });
      router.push("/strategy");
    } catch {
      if (!controller.signal.aborted) setNotice("agent.error");
    } finally {
      activeRequest.current = null;
      setPlanning(false);
    }
  }

  function standardBorrow() {
    setTouched(true);
    if (blocked || error || planning) return;
    if (demo && !connected) connectDemo();
    update({ amount, receiveChain: chain, mode: "standard", riskAccepted: false, quote: undefined,
      savedQuote: options.length ? borrowing.quote : undefined, selectedMarketId: undefined, marketApr: undefined });
    router.push("/compare");
  }

  if (flow.pending) return <button className={btnPrimary} onClick={() => router.push("/review")}>{t("protect.resume")} →</button>;

  return (
    <div className="stagger">
      <Steps current="intent" />
      <div className="grid items-start gap-y-section lg:grid-cols-[minmax(0,1fr)_minmax(30rem,47%)] lg:grid-rows-[auto_1fr] lg:gap-x-10 xl:gap-x-16">
        <h1 className="font-display text-hero font-normal tracking-tight text-balance">
          {t("intent.title")}
        </h1>
        <section className="order-last lg:order-none lg:col-start-1 lg:row-start-2" aria-label={t("intent.how")}>
          <ul className="grid gap-group">
            {how.map(([title, body, icon]) => (
              <li key={title} className="flex gap-4">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-ink/10 bg-ink/5 text-cobalt">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d={icon} />
                  </svg>
                </span>
                <div>
                  <h2 className="font-semibold">{t(title)}</h2>
                  <p className="mt-1 text-sm text-ink-soft">{t(body)}</p>
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-section flex items-start gap-3 rounded-xl border border-cinnabar/30 bg-cinnabar/5 px-4 py-inset">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" className="shrink-0 text-cinnabar" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M12 3 2.5 20h19L12 3Z" />
              <path d="M12 10v4M12 17.2v.01" />
            </svg>
            <p className="text-sm text-ink-soft"><strong className="mr-2 font-semibold text-cinnabar">{t("intent.riskTitle")}</strong>{t("intent.riskBody")}</p>
          </div>
        </section>

        <form className="borrow-card min-w-0 space-y-group rounded-2xl border border-glaze-line bg-glaze p-panel text-glaze-ink lg:col-start-2 lg:row-span-2 lg:row-start-1"
          noValidate onSubmit={e => { e.preventDefault(); void plan(); }}>
          <fieldset className="min-w-0 space-y-group" disabled={planning}>
            <div>
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <label className="font-semibold" htmlFor="amount">{t("intent.amount")}</label>
                <p id="amount-help" aria-live="polite" className={`text-caption ${showError ? "text-glaze-danger" : "text-glaze-soft"}`}>{help}</p>
              </div>
              <div className="borrow-field mt-2 flex min-h-14 items-center gap-2 rounded-xl border border-[#c5d0e0] bg-white px-4">
                <input id="amount" inputMode="decimal" autoComplete="off" placeholder="25"
                  className="figure w-0 flex-1 text-2xl outline-none placeholder:text-[#9badc2] sm:text-3xl"
                  value={flow.amount} onChange={e => edit({ amount: e.target.value.replace(",", ".") })}
                  onBlur={() => setTouched(true)} aria-invalid={showError} aria-describedby="amount-help" />
                <div className="flex items-center gap-3 text-sm font-semibold text-glaze-soft">
                  USDC
                  {maximum && <button type="button" className="rounded-lg bg-[#e8f0fb] px-2 py-1 text-xs text-action hover:bg-[#dbe8fa]"
                    onClick={() => edit({ amount: maximum })}>MAX</button>}
                </div>
              </div>
            </div>
            <Choices name="chain" title={t("review.receive")} values={chains} value={chain}
              describe={id => id === "ethereum-sepolia" ? "USDC · Sepolia" : "USDCx · Cardano Preprod"}
              change={receiveChain => edit({ receiveChain, receiveAddress: "" })} />
            {bridge && walletLower && !overBridge && <p role="status" className="text-sm text-glaze-soft">
              {t("intent.bridgeLimit", { max: cap })}
            </p>}
            <Choices name="term" title={t("intent.term")} hint={t("intent.planning")} values={terms} value={flow.termPreference}
              describe={id => t(`intent.term.${id}`)} change={termPreference => edit({ termPreference })} />
            <div>
              <Choices name="preference" title={t("intent.preference")} values={profiles} value={preference}
                describe={id => t(`plan.${id}`)} change={riskPreference => edit({ riskPreference })} />
              <p className="mt-2 text-caption text-glaze-soft">{t(`plan.why.${preference}`)}</p>
            </div>
          </fieldset>
          <div className="space-y-1 border-t border-glaze-line pt-inset text-caption text-glaze-soft">
            {funds != null && <div className="flex flex-wrap justify-between gap-1">
              <span>{t("protect.available")}</span><strong className="figure text-glaze-ink">{ada(funds)}</strong>
            </div>}
            <p>{t("intent.collateralNote", {
              ltv: Math.round(config.maxLtv * 100) + "%", price: "$" + config.adaUsdPrice,
            })}</p>
          </div>
          {status && <p role="status" className="text-sm text-glaze-danger">{t(status)}</p>}
          <div className="grid items-center gap-2 sm:grid-cols-[2fr_3fr] sm:gap-3">
            {owner ? <button type="submit" className="flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-action px-3 text-sm font-semibold text-white transition enabled:hover:bg-[#163c68] disabled:cursor-not-allowed disabled:bg-glaze-line disabled:text-glaze-soft"
              disabled={planning || !!blocked || !!error} aria-busy={planning}>
              {planning && <span className="size-4 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin" aria-hidden />}
              {t(planning ? "agent.busy" : options.length ? "intent.jump" : "agent.apply")} {!planning && "→"}
            </button> : <ConnectWallet block />}
            <button type="button" className="min-h-11 w-full rounded-full text-sm font-semibold text-action sm:order-first enabled:hover:underline disabled:cursor-not-allowed disabled:text-[#66758b]"
              disabled={planning || !!blocked || !!error} onClick={standardBorrow}>{t("intent.standard")}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
