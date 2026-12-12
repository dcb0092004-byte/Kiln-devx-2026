"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { Steps } from "@/components/steps";
import { Strategies } from "@/components/strategies";
import { profiles, terms, validateProposal, type PlanRequest } from "@/lib/agent";
import { ConnectWallet } from "@/components/connect-wallet";
import { DEMO_ADDRESS, USE_TX_STUB } from "@/lib/env";
import { formatAda } from "@/lib/fees";
import { type FlowState, useFlow } from "@/lib/flow";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { solver } from "@/lib/solver-client";
import { orderFee, protectedMax, strategies, type Quote } from "@/lib/strategies";
import { btnGhost, btnPrimary, h1, input, label } from "@/lib/ui";
import { useSolverConfig } from "@/lib/use-solver-config";
import { amountError } from "@/lib/validate";
import { useWallet } from "@/lib/wallet";

const chains = ["ethereum-sepolia", "cardano-preprod"] as const;
const ada = (value: bigint) => formatAda(Number(value) / 1e6, 6);

function Choices<T extends string>({ name, title, values, value, describe, change }: {
  name: string; title: string; values: readonly T[]; value: T;
  describe: (option: T) => string; change: (option: T) => void;
}) {
  return <fieldset>
    <legend className={label}>{title}</legend>
    <div className="mt-2 grid auto-cols-fr grid-flow-col gap-2">
      {values.map(option => <label key={option} className={`relative grid cursor-pointer place-items-center rounded-xl border px-1 py-3 text-center text-xs font-semibold transition has-focus-visible:ring-2 has-focus-visible:ring-ember sm:text-sm ${value === option ? "border-ink bg-ink text-paper" : "border-line hover:border-ink"}`}>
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
  const { config, offline } = useSolverConfig();
  const { connected, connectDemo, refreshBalance } = useWallet();
  const [touched, setTouched] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [notice, setNotice] = useState<MessageKey>();
  const chain = flow.receiveChain ?? "ethereum-sepolia";
  const bridge = !USE_TX_STUB && chain === "cardano-preprod";
  const [limit, setLimit] = useState<string | null>();
  useEffect(() => {
    if (!bridge) return;
    let alive = true;
    const refresh = async () => {
      const value = await solver.usdcxLimit().catch(() => null);
      if (alive) setLimit(value);
    };
    void refresh();
    window.addEventListener("focus", refresh);
    return () => {
      alive = false;
      window.removeEventListener("focus", refresh);
    };
  }, [bridge]);
  if (!config) return <p role="status">{t(offline ? "common.solverOffline" : "protect.wait")}</p>;
  const demo = USE_TX_STUB && (!connected || connected.demo);
  const owner = demo ? DEMO_ADDRESS : connected?.address;
  const funds = demo ? null : connected?.lovelace;
  const preference = flow.riskPreference ?? "balanced";
  const amount = flow.amount.trim();
  const cap = bridge ? Math.min(Number(limit ?? 0), config.maxBorrowUsdc) : config.maxBorrowUsdc;
  const error = amountError(amount, cap);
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
  const balance = funds === null ? null : funds?.toString();
  const quote = flow.quote;
  const options = !error && quote && balance === quote.balance && owner === quote.owner &&
    quote.intent?.borrowUsdc === amount && quote.intent.receiveChain === chain ? strategies(quote, config) : [];
  const selected = options.find(option => option.id === quote?.selected);
  const blocked = flow.pending ? "protect.retry" : !owner ? "wallet.needed" : connected?.networkId === 1 ? "wallet.wrongNetwork"
    : funds === undefined ? "protect.unavailable" : undefined;
  const status = blocked ?? notice;

  function edit(patch: Partial<FlowState>) {
    if (patch.receiveChain && patch.receiveChain !== chain) setLimit(undefined);
    setNotice(undefined);
    update({ ...patch, mode: undefined, quote: undefined, selectedMarketId: undefined, marketApr: undefined, riskAccepted: false });
  }

  async function plan() {
    setTouched(true);
    if (!config || planning || blocked || error || !owner || balance === undefined || options.length) return;
    if (demo && !connected) connectDemo();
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
        body: JSON.stringify(request) });
      const proposal = res.ok ? validateProposal((await res.json()).proposal) : undefined;
      if (!proposal) throw new Error();
      const draft: Quote = { intent: { borrowUsdc: amount, receiveChain: chain }, proposal,
        owner, balance: currentFunds === null ? null : String(currentFunds), fee: String(orderFee(amount, config)), price: config.adaUsdPrice };
      if (!strategies(draft, config).length) {
        setNotice(strategies({ ...draft, balance: null }, config).length ? "intent.noFunds" : "intent.small");
        return;
      }
      update({ quote: draft });
      requestAnimationFrame(() => document.getElementById("strategies")?.scrollIntoView({ behavior: "smooth" }));
    } catch {
      setNotice("agent.error");
    } finally {
      setPlanning(false);
    }
  }

  function next(standard: boolean) {
    setTouched(true);
    if (blocked || error || planning || (!standard && !selected)) return;
    if (demo && !connected) connectDemo();
    update({ amount, receiveChain: chain, mode: standard ? "standard" : "protected", riskAccepted: false, quote: standard ? undefined : quote });
    router.push("/compare");
  }

  if (flow.pending) return <button className={btnPrimary} onClick={() => router.push("/review")}>{t("protect.resume")} →</button>;

  return <>
    <Steps current={0} />
    <h1 className={h1}>{t("intent.title")}</h1>
    <p className="mt-3 text-ink-soft">{t("intent.lead")}</p>
    <form className="mt-6 grid gap-6 lg:grid-cols-[1.25fr_1fr]" noValidate
      onSubmit={e => { e.preventDefault(); void plan(); }}>
      <fieldset className="tile min-w-0 space-y-5 p-5 sm:p-7" disabled={planning}>
        <div>
          <label className={label} htmlFor="amount">{t("intent.amount")}</label>
          <div className="relative mt-2">
            <input id="amount" inputMode="decimal" autoComplete="off" placeholder="25"
              className={`${input} figure text-2xl ${maximum ? "pr-32" : "pr-16"}`}
              value={flow.amount} onChange={e => edit({ amount: e.target.value.replace(",", ".") })}
              onBlur={() => setTouched(true)} aria-invalid={showError} aria-describedby="amount-help" />
            <div className="absolute inset-y-0 right-3 flex items-center gap-3 text-sm font-semibold text-ink-soft">
              USDC
              {maximum && <button type="button" className="rounded-lg bg-ember-soft px-2 py-1 text-xs text-clay hover:bg-line"
                onClick={() => edit({ amount: maximum })}>MAX</button>}
            </div>
          </div>
          <p id="amount-help" aria-live="polite" className={`mt-2 text-sm ${showError ? "text-danger" : "text-ink-soft"}`}>{help}</p>
        </div>
        <Choices name="chain" title={t("review.receive")} values={chains} value={chain}
          describe={id => id === "ethereum-sepolia" ? "USDC · Sepolia" : "USDCx · Cardano Preprod"}
          change={receiveChain => edit({ receiveChain, receiveAddress: "" })} />
        {bridge && walletLower && !overBridge && <p role="status" className="text-sm text-ink-soft">
          {t("intent.bridgeLimit", { max: cap })}
        </p>}
        <Choices name="term" title={t("intent.term")} values={terms} value={flow.termPreference}
          describe={id => t(`intent.term.${id}`)} change={termPreference => edit({ termPreference })} />
        <div>
          <Choices name="preference" title={t("intent.preference")} values={profiles} value={preference}
            describe={id => t(`plan.${id}`)} change={riskPreference => edit({ riskPreference })} />
          <p className="mt-2 text-sm text-ink-soft">{t(`plan.why.${preference}`)}</p>
        </div>
      </fieldset>

      <aside className="tile flex min-w-0 flex-col gap-4 p-5 sm:p-7">
        <div>
          <p className={label}>{t(selected ? "plan.title" : "agent.title")}</p>
          <h2 className="mt-2 font-display text-3xl">{t(selected ? `plan.${selected.id}` : `plan.${preference}`)}</h2>
        </div>
        <div className="space-y-3 border-y border-line py-4 text-sm">
          {funds != null && <div className="flex flex-wrap justify-between gap-1">
            <span>{t("protect.available")}</span><strong className="figure">{ada(funds)}</strong>
          </div>}
          {selected && <>
            <div className="flex flex-wrap justify-between"><span>{t("review.lock")}</span><strong>{formatAda(selected.collateral, 0)}</strong></div>
            <div className="flex flex-wrap justify-between"><span>{t("protect.grant")}</span><strong>{ada(selected.reserve)}</strong></div>
            <div className="flex flex-wrap justify-between"><span>{t("review.fee")}</span><strong>{ada(selected.fee)}</strong></div>
            <div className="flex flex-wrap justify-between"><span>{t("protect.total")}</span><strong>{ada(selected.total)}</strong></div>
          </>}
          <p className="text-xs text-ink-soft">{t("intent.collateralNote", {
            ltv: Math.round(config.maxLtv * 100) + "%", price: "$" + config.adaUsdPrice,
          })}</p>
          <p className="text-ink-soft">{t("agent.note")}</p>
        </div>
        <div role="status" className="text-sm text-clay">{status && t(status)}</div>
        {!owner && <ConnectWallet />}
        <div className="mt-auto space-y-3">
          {!options.length && <button type="submit" className={`${btnPrimary} w-full py-3 text-base`} disabled={planning || !!blocked || !!error}>
            {t(planning ? "agent.busy" : "agent.apply")} →
          </button>}
          <p className="text-xs text-ink-soft">{t("intent.source")}</p>
          {!options.length && <button type="button" className={`${btnGhost} w-full`} disabled={planning || !!blocked || !!error}
            onClick={() => next(true)}>{t("intent.standard")} →</button>}
        </div>
      </aside>
    </form>
    {quote && options.length > 0 && <Strategies quote={quote} options={options} next={() => next(false)}
      choose={id => id ? update({ quote: { ...quote, selected: id }, riskAccepted: false }) : next(true)} />}
  </>;
}
