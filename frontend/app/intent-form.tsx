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
  ["intent.how.plan", "agent.note"],
  ["intent.how.lock", "intent.source"],
  ["intent.how.receive", "intent.how.receiveBody"],
] as const;

const chains = ["ethereum-sepolia", "cardano-preprod"] as const;
const ada = (value: bigint) => formatAda(Number(value) / 1e6, 6);

function Choices<T extends string>({ name, title, values, value, describe, change }: {
  name: string; title: string; values: readonly T[]; value: T;
  describe: (option: T) => string; change: (option: T) => void;
}) {
  return <fieldset>
    <legend className="text-sm font-semibold">{title}</legend>
    <div className="mt-2 lg:mt-1 compact:mt-0.5 grid auto-cols-fr grid-flow-col gap-2">
      {values.map(option => <label key={option} className={`relative grid cursor-pointer place-items-center min-h-11 lg:min-h-10 compact:min-h-9 compact:py-1 rounded-xl border px-1.5 py-2 text-center text-xs font-medium transition has-focus-visible:ring-2 has-focus-visible:ring-[#1d4e89] has-focus-visible:ring-offset-2 sm:text-sm ${value === option ? "border-[#1d4e89] bg-[#e8f0fb] text-[#153f74]" : "border-[#c5d0e0] bg-white text-[#46556b] hover:border-[#1d4e89]"}`}>
        <input type="radio" name={name} value={option} checked={value === option} onChange={() => change(option)}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-wait" />
        {describe(option)}
      </label>)}
    </div>
  </fieldset>;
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
      <Steps current="intent" className="mb-6" />
      <div className="grid items-start gap-y-6 lg:gap-y-4 compact:gap-y-2 lg:grid-rows-[auto_1fr] lg:grid-cols-[minmax(0,1fr)_500px] lg:gap-x-8 xl:gap-x-16">
        <div className="min-w-0 lg:col-start-1 lg:row-start-1">
          <h1 className="font-display text-[36px] font-normal leading-[1.03] tracking-[-0.025em] text-[#f5f7fb] sm:text-[52px] lg:text-[46px] xl:text-[54px] compact:text-[44px]">
            {t("intent.title")}
          </h1>
          <p className="mt-4 max-w-[520px] text-base leading-relaxed text-[#c3d1e6] sm:text-[19px] lg:mt-2.5 lg:text-[17px] lg:leading-normal compact:mt-1 compact:leading-snug">{t("intent.lead")}</p>
        </div>
        <section className="order-last max-w-[520px] lg:order-none lg:col-start-1 lg:row-start-2 lg:mt-2 compact:mt-0">
          <div>
            <div className="text-xs font-semibold uppercase tracking-[0.1em] text-[#a9bcd6]">{t("intent.how")}</div>
            <ol className="mt-5 lg:mt-3 compact:mt-2">
              {how.map(([title, body], i) => (
                <li key={title} className="flex gap-[18px]">
                  <div className="flex flex-col items-center">
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border-[1.5px] border-[#9db8dc] text-[13px] font-semibold text-[#dbe6f5]">
                      {i + 1}
                    </span>
                    {i < how.length - 1 && <span className="min-h-5 w-px flex-1 bg-[rgb(245_247_251/0.2)]" />}
                  </div>
                  <div className={i < how.length - 1 ? "pb-6 lg:pb-3 compact:pb-1.5" : undefined}>
                    <div className="text-base font-semibold text-[#f5f7fb]">{t(title)}</div>
                    <p className="mt-0.5 text-[15px] leading-relaxed lg:leading-snug compact:leading-tight text-[#b4c4dc]">{t(body)}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>

          <div className="mt-8 lg:mt-3 lg:py-3 compact:mt-1.5 compact:py-2 rounded-[14px] border border-[#c4512c] bg-[rgb(196_81_44/0.1)] px-5 py-[18px]">
            <div className="flex items-center gap-2.5 text-[15px] font-semibold text-[#f5f7fb]">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#e0714a" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M12 3 2.5 20h19L12 3Z" />
                <path d="M12 10v4M12 17.2v.01" />
              </svg>
              {t("intent.riskTitle")}
            </div>
            <p className="mt-2 lg:mt-1 compact:leading-snug text-[14.5px] leading-relaxed text-[#d3deee]">{t("intent.riskBody")}</p>
          </div>
        </section>

        <form className="borrow-card min-w-0 space-y-4 lg:space-y-2.5 compact:space-y-1.5 rounded-[22px] border border-[#dfe5ee] bg-[#fbfcfe] p-5 text-[#172033] sm:p-[30px] lg:px-6 lg:py-4 compact:py-3 lg:col-start-2 lg:row-span-2 lg:row-start-1"
          noValidate onSubmit={e => { e.preventDefault(); void plan(); }}>
          <fieldset className="min-w-0 space-y-4 lg:space-y-2.5 compact:space-y-1.5" disabled={planning}>
            <div>
              <label className="text-sm font-semibold" htmlFor="amount">{t("intent.amount")}</label>
              <div className="borrow-field mt-2 lg:mt-1 lg:py-2 compact:py-1 flex items-center gap-2 rounded-[14px] border border-[#c5d0e0] bg-white px-4 py-3">
                <input id="amount" inputMode="decimal" autoComplete="off" placeholder="25"
                  className="figure w-0 flex-1 text-2xl outline-none placeholder:text-[#9badc2] sm:text-3xl"
                  value={flow.amount} onChange={e => edit({ amount: e.target.value.replace(",", ".") })}
                  onBlur={() => setTouched(true)} aria-invalid={showError} aria-describedby="amount-help" />
                <div className="flex items-center gap-3 text-sm font-semibold text-[#566074]">
                  USDC
                  {maximum && <button type="button" className="rounded-lg bg-[#e8f0fb] px-2 py-1 text-xs text-[#1d4e89] hover:bg-[#dbe8fa]"
                    onClick={() => edit({ amount: maximum })}>MAX</button>}
                </div>
              </div>
              <p id="amount-help" aria-live="polite" className={`mt-1.5 text-[13px] ${showError ? "text-[#a12f1c]" : "text-[#566074]"}`}>{help}</p>
            </div>
            <Choices name="chain" title={t("review.receive")} values={chains} value={chain}
              describe={id => id === "ethereum-sepolia" ? "USDC · Sepolia" : "USDCx · Cardano Preprod"}
              change={receiveChain => edit({ receiveChain, receiveAddress: "" })} />
            {bridge && walletLower && !overBridge && <p role="status" className="text-sm text-[#566074]">
              {t("intent.bridgeLimit", { max: cap })}
            </p>}
            <Choices name="term" title={t("intent.term")} values={terms} value={flow.termPreference}
              describe={id => t(`intent.term.${id}`)} change={termPreference => edit({ termPreference })} />
            <div>
              <Choices name="preference" title={t("intent.preference")} values={profiles} value={preference}
                describe={id => t(`plan.${id}`)} change={riskPreference => edit({ riskPreference })} />
              <p className="mt-1.5 text-[13px] text-[#566074]">{t(`plan.why.${preference}`)}</p>
            </div>
          </fieldset>
          <div className="space-y-1 border-t border-[#dfe5ee] pt-3 lg:pt-2 compact:pt-1 text-[13px] text-[#566074]">
            {funds != null && <div className="flex flex-wrap justify-between gap-1">
              <span>{t("protect.available")}</span><strong className="figure text-[#172033]">{ada(funds)}</strong>
            </div>}
            <p>{t("intent.collateralNote", {
              ltv: Math.round(config.maxLtv * 100) + "%", price: "$" + config.adaUsdPrice,
            })}</p>
          </div>
          {status && <p role="status" className="text-sm text-[#963d29]">{t(status)}</p>}
          {!owner && <ConnectWallet block />}
          <div className="space-y-2 lg:space-y-1 compact:space-y-0">
            {owner && <button type="submit" className="flex min-h-12 lg:min-h-11 w-full items-center justify-center gap-2 rounded-full bg-[#1d4e89] font-semibold text-white transition enabled:hover:bg-[#163c68] disabled:cursor-not-allowed disabled:bg-[#dfe5ee] disabled:text-[#566074]"
              disabled={planning || !!blocked || !!error} aria-busy={planning}>
              {planning && <span className="size-4 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin" aria-hidden />}
              {t(planning ? "agent.busy" : options.length ? "intent.jump" : "agent.apply")} {!planning && "→"}
            </button>}
            <button type="button" className="min-h-9 lg:min-h-8 w-full rounded-full text-sm font-semibold text-[#1d4e89] enabled:hover:underline disabled:cursor-not-allowed disabled:text-[#66758b]"
              disabled={planning || !!blocked || !!error} onClick={standardBorrow}>{t("intent.standard")} →</button>
          </div>
        </form>
      </div>
    </div>
  );
}
