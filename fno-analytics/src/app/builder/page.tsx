"use client";
import { useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import { useBanList, useChain, useChainFor, useFutures } from "@/hooks/useData";
import { useStore } from "@/store/useStore";
import { ErrorNote, Metric, PageLoading, Panel, Tabs, Toggle } from "@/components/ui";
import { LegsEditor, legLiquidity } from "@/components/builder/LegsEditor";
import { PayoffChart } from "@/components/builder/PayoffChart";
import { GreeksChart } from "@/components/builder/GreeksChart";
import { ScenarioHeatmap } from "@/components/builder/ScenarioHeatmap";
import { ChargesCard } from "@/components/builder/ChargesCard";
import { RiskWarnings } from "@/components/builder/RiskWarnings";
import { AdjustmentsPanel } from "@/components/builder/AdjustmentsPanel";
import { suggestAdjustments } from "@/lib/strategy/adjust";
import { activeLegs, chartRangePct, computeMetrics, greeksCurve, horizonDays, legValueAt, payoffCurve, payoffTable, scenarioGrid } from "@/lib/strategy/payoff";
import { describeLegs, fillLegFromChain, instantiateTemplate, newLegId, TEMPLATES, type View } from "@/lib/strategy/templates";
import { optimize, type Objective } from "@/lib/strategy/optimizer";
import { atmIV, cleanSmile, refPrice, smileCdf } from "@/lib/analytics/vol";
import { strategyCharges, DEFAULT_CHARGE_RATES } from "@/lib/charges";
import { decodeStrategy, downloadText, encodeStrategy, legsToCsv } from "@/lib/share";
import type { Leg, Strategy } from "@/lib/strategy/types";
import type { Chain } from "@/lib/types";
import { fmtINR, fmtNum, fmtPct, signClass } from "@/lib/format";
import { yearsToExpiry } from "@/lib/pricing/black76";

type AnalysisTab = "payoff" | "table" | "scenario" | "greeks" | "optimizer";
const VIEWS: View[] = ["Bullish", "Bearish", "Neutral", "Volatile"];

export default function BuilderPage() {
  const { data: chain, error, refresh } = useChain();
  const symbol = useStore((s) => s.symbol);
  const legs = useStore((s) => s.legs);
  const setLegs = useStore((s) => s.setLegs);
  const setSymbol = useStore((s) => s.setSymbol);
  const whatIf = useStore((s) => s.whatIf);
  const setWhatIf = useStore((s) => s.setWhatIf);
  const saved = useStore((s) => s.savedStrategies);
  const saveStrategy = useStore((s) => s.saveStrategy);
  const loadStrategy = useStore((s) => s.loadStrategy);
  const deleteStrategy = useStore((s) => s.deleteStrategy);
  const brokerage = useStore((s) => s.brokeragePerOrder);
  const setBrokerage = useStore((s) => s.setBrokerage);

  const { data: fut } = useFutures(symbol);
  const { data: ban } = useBanList();
  const nextExpiry = chain ? chain.expiries[chain.expiries.indexOf(chain.expiry) + 1] : undefined;
  const { data: nextChainRaw } = useChainFor(symbol, nextExpiry);
  const nextChain = nextChainRaw && nextChainRaw.symbol === symbol && nextChainRaw.expiry === nextExpiry ? nextChainRaw : undefined;

  const [targetPrice, setTargetPrice] = useState<number | undefined>();
  const [tab, setTab] = useState<AnalysisTab>("payoff");
  const [tplView, setTplView] = useState<View>("Bullish");
  const [optView, setOptView] = useState<View | "Any">("Any");
  const [objective, setObjective] = useState<Objective>("balanced");
  const [definedOnly, setDefinedOnly] = useState(false);
  const [lossBudget, setLossBudget] = useState<number | undefined>();
  const [saveName, setSaveName] = useState("");
  const [toast, setToast] = useState<string>();
  // Undo is offered only while the legs are exactly the ones the adjustment produced.
  const [undo, setUndo] = useState<{ before: Leg[]; after: Leg[] }>();

  // Load a strategy shared via URL fragment (#s=…), once.
  useEffect(() => {
    const m = /[#&]s=([A-Za-z0-9_-]+)/.exec(window.location.hash);
    if (!m) return;
    const shared = decodeStrategy(m[1], newLegId);
    history.replaceState(null, "", window.location.pathname);
    if (!shared) { queueMicrotask(() => setToast("That share link is invalid or damaged.")); return; }
    setSymbol(shared.symbol);
    setLegs(shared.legs);
    queueMicrotask(() => setToast(`Loaded shared ${shared.symbol} strategy (${shared.legs.length} legs). Entry prices are the sharer's.`));
  }, [setLegs, setSymbol]);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(undefined), 5000);
    return () => clearTimeout(id);
  }, [toast]);

  const now = useMemo(() => (chain ? new Date(chain.asOf) : undefined), [chain]);
  const chainFor = useMemo(() => (e: string): Chain | undefined => (chain && e === chain.expiry ? chain : nextChain && e === nextChain.expiry ? nextChain : undefined), [chain, nextChain]);
  const fill = (l: Leg) => (chain ? fillLegFromChain(l, chainFor(l.expiry) ?? chain, fut?.contracts) : l);

  const model = useMemo(() => {
    if (!chain || !now) return undefined;
    const strategy: Strategy = { symbol: chain.symbol, lotSize: chain.lotSize, legs, carry: chain.carry };
    const spot = whatIf.spotOverride ?? chain.spot;
    const live = activeLegs(strategy);
    const hDays = live.length ? horizonDays(strategy, now) : yearsToExpiry(chain.expiry, now) * 365;
    // Use the smile of the chain that expires at the horizon (if loaded) for IV and the smile-implied POP.
    const hExpiry = live.length ? live.reduce((a, l) => (yearsToExpiry(l.expiry, now) < yearsToExpiry(a.expiry, now) ? l : a)).expiry : chain.expiry;
    const hChain = chainFor(hExpiry) ?? chain;
    const ivRaw = atmIV(hChain);
    const iv = isFinite(ivRaw) ? ivRaw : 15;
    const F = refPrice(hChain);
    const cdf = live.length && chainFor(hExpiry) ? smileCdf(cleanSmile(hChain.rows, F), F * (spot / hChain.spot), Math.max(hDays, 0.01) / 365, whatIf.rate / 100) : undefined;
    const metrics = live.length ? computeMetrics(strategy, spot, iv, chain.isIndex, whatIf, now, { smileCdf: cdf }) : undefined;
    const rangePct = chartRangePct(spot, iv, Math.max(hDays, 1));
    return { strategy, spot, hDays, iv, metrics, rangePct, live };
  }, [chain, now, legs, whatIf, chainFor]);

  const curves = useMemo(() => {
    if (!model || !now || !model.live.length) return undefined;
    const { strategy, spot, rangePct, hDays } = model;
    const step = (spot * rangePct) / 10;
    const levels = Array.from({ length: 21 }, (_, i) => Math.round(spot + (i - 10) * step));
    const scenSpots = Array.from({ length: 11 }, (_, i) => Math.round(spot * (1 + rangePct * (i - 5) / 5)));
    const nRows = Math.min(8, Math.max(2, Math.ceil(hDays) + 1));
    const scenDays = Array.from({ length: nRows }, (_, i) => Math.round(((hDays * i) / (nRows - 1)) * 10) / 10);
    return {
      payoff: payoffCurve(strategy, spot, whatIf, now, 161, rangePct),
      greeks: tab === "greeks" ? greeksCurve(strategy, spot, whatIf, now, 81, rangePct) : [],
      table: payoffTable(strategy, levels, whatIf, now),
      scenario: tab === "scenario" ? { grid: scenarioGrid(strategy, scenSpots, scenDays, { ...whatIf, spotOverride: undefined }, now), spots: scenSpots, days: scenDays } : undefined,
    };
  }, [model, now, whatIf, tab]);

  const charges = useMemo(() => {
    if (!chain || !now || !legs.length) return undefined;
    const carry = chain.carry ?? whatIf.rate / 100;
    return strategyCharges(legs, chain.lotSize, (l) => legValueAt(l, chain.spot, now, 0, { ...whatIf, ivShift: 0 }, carry), { ...DEFAULT_CHARGE_RATES, brokeragePerOrder: brokerage });
  }, [chain, now, legs, whatIf, brokerage]);

  const adjustments = useMemo(() => {
    if (!chain || !now || !model?.live.length) return [];
    return suggestAdjustments({ strategy: model.strategy, spot: model.spot, now, w: whatIf, isIndex: chain.isIndex, chain, chainFor, futures: fut?.contracts });
  }, [chain, now, model, whatIf, chainFor, fut]);

  const opt = useMemo(() => {
    if (!chain || !now || tab !== "optimizer") return [];
    // Every candidate's horizon is the loaded chain's expiry, so one smile-implied distribution serves them all.
    const F = refPrice(chain);
    const smile = smileCdf(cleanSmile(chain.rows, F), F, Math.max(yearsToExpiry(chain.expiry, now), 0.01 / 365), whatIf.rate / 100);
    return optimize(
      { chain, futures: fut?.contracts, nextExpiry },
      { view: optView, targetPrice: targetPrice ?? chain.spot, targetDays: whatIf.targetDays, atmIv: model?.iv ?? 15, objective, definedRiskOnly: definedOnly, maxLossBudget: lossBudget, smileCdf: smile },
      whatIf,
      now,
    ).slice(0, 40);
  }, [chain, now, tab, fut, nextExpiry, optView, targetPrice, whatIf, model?.iv, objective, definedOnly, lossBudget]);

  if (error && !chain) return <ErrorNote detail={error} onRetry={refresh} />;
  if (!chain || !model || !now) return <PageLoading label="Loading option chain…" />;

  const { metrics, spot, hDays } = model;
  const maxDays = Math.max(0, Math.floor(hDays));
  const targetDays = Math.min(whatIf.targetDays, maxDays);

  const applyTemplate = (id: string) => {
    const t = TEMPLATES.find((x) => x.id === id);
    if (!t) return;
    const built = instantiateTemplate(t, { chain, futures: fut?.contracts, nextExpiry, now });
    if (!built.length) { setToast(`${t.name} needs a second expiry, which is not listed for ${chain.symbol}.`); return; }
    setLegs(built.map(fill));
  };

  const warnings: { tone: "warn" | "down" | "accent"; text: string }[] = [];
  if (chain.source === "sample") warnings.push({ tone: "warn", text: "Sample data: NSE is unreachable from this server, so prices are model-generated. Do not use these numbers for trading decisions." });
  if (legs.length && ban?.symbols.includes(chain.symbol)) warnings.push({ tone: "down", text: `${chain.symbol} is in the F&O ban period: exchanges allow only trades that reduce open positions.` });
  if (metrics?.maxLoss === "Unlimited") warnings.push({ tone: "down", text: "Unlimited loss: at least one side of this position has no hedge. A large move can lose more than the margin blocked." });
  if (metrics && metrics.margin.expiryDayElm > 0) warnings.push({ tone: "warn", text: `Expiry day: an extra 2% exposure margin (${fmtINR(metrics.margin.expiryDayElm)}) applies to short index options expiring today.` });
  const illiquid = legs.filter((l) => !l.disabled && !legLiquidity(l, chainFor(l.expiry)).ok);
  if (illiquid.length) warnings.push({ tone: "warn", text: `Illiquid leg${illiquid.length > 1 ? "s" : ""}: ${describeLegs(illiquid)}. Fills may be far from the quoted price.` });
  const expired = legs.filter((l) => !l.disabled && yearsToExpiry(l.expiry, now) <= 0);
  if (expired.length) warnings.push({ tone: "down", text: `Expired leg${expired.length > 1 ? "s" : ""}: ${describeLegs(expired)}. Remove or roll them.` });
  if (whatIf.spotOverride !== undefined) warnings.push({ tone: "accent", text: `Spot override is on (${fmtNum(whatIf.spotOverride, 0)} vs live ${fmtNum(chain.spot, 0)}).` });

  const share = async () => {
    const url = `${window.location.origin}/builder#s=${encodeStrategy(chain.symbol, legs)}`;
    try { await navigator.clipboard.writeText(url); setToast("Share link copied to clipboard."); }
    catch { window.prompt("Copy this link", url); }
  };
  const exportCsv = () => downloadText(`${chain.symbol}-strategy.csv`, legsToCsv(chain.symbol, chain.lotSize, legs), "text/csv");
  const exportJson = () => downloadText(`${chain.symbol}-strategy.json`, JSON.stringify({ symbol: chain.symbol, lotSize: chain.lotSize, spot: chain.spot, asOf: chain.asOf, legs, metrics }, null, 2), "application/json");

  return (
    <div className="grid grid-cols-12 gap-3">
      {toast && <div role="status" className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 panel px-4 py-2 text-[12.5px] shadow-xl border-accent/40">{toast}</div>}
      <div className="col-span-12 xl:col-span-9 flex flex-col gap-3 min-w-0">
        <Panel title={`Legs · ${chain.symbol}`} subtitle={`Valued at ${fmtNum(chain.spot)} · lot ${chain.lotSize} · carry ${fmtPct((chain.carry ?? 0) * 100, 2, false)} (${chain.forwardSource ?? "model"})`} right={
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn" disabled={!legs.length} onClick={share} title="Copy a link that reopens this strategy">Share</button>
            <button className="btn" disabled={!legs.length} onClick={exportCsv}>CSV</button>
            <button className="btn" disabled={!legs.length} onClick={exportJson}>JSON</button>
            <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (legs.length && saveName.trim()) { saveStrategy(saveName.trim().slice(0, 40)); setSaveName(""); setToast("Strategy saved in this browser."); } }}>
              <input className="input w-32" placeholder="Save as…" aria-label="Strategy name" maxLength={40} value={saveName} onChange={(e) => setSaveName(e.target.value)} />
              <button className="btn" type="submit" disabled={!legs.length || !saveName.trim()}>Save</button>
            </form>
          </div>
        }>
          <LegsEditor chain={chain} market={{ chainFor, futures: fut?.contracts }} />
        </Panel>

        <RiskWarnings items={warnings} />
        <AdjustmentsPanel items={adjustments} onApply={(l) => { setUndo({ before: legs, after: l }); setLegs(l); setToast("Adjustment applied."); }} onUndo={undo && undo.after === legs ? () => { setLegs(undo.before); setUndo(undefined); } : undefined} />

        {metrics && (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-2">
            <Metric label="Max profit" value={fmtINR(metrics.maxProfit)} tone="up" sub={metrics.singleExpiry ? "at expiry" : "at near expiry (model)"} />
            <Metric label="Max loss" value={fmtINR(metrics.maxLoss)} tone="down" sub={metrics.rewardRisk === null ? undefined : `R:R ${metrics.rewardRisk.toFixed(2)} : 1`} />
            <Metric label="Breakevens" value={metrics.breakevens.length ? metrics.breakevens.map((b) => fmtNum(b, 0)).join(" / ") : "–"} sub={metrics.breakevens.length ? metrics.breakevens.map((b) => fmtPct(((b - spot) / spot) * 100, 1)).join(" / ") : undefined} />
            <Metric label="Prob. of profit" value={`${metrics.pop.toFixed(1)}%`} tone="accent" sub={metrics.popSmile !== null ? `Smile-implied ${metrics.popSmile.toFixed(1)}%` : "Lognormal at ATM IV"} hint="Risk-neutral probability that the position is profitable at the nearest expiry. The smile-implied figure uses the whole IV skew (Breeden–Litzenberger)." />
            <Metric label="P(max profit)" value={`${metrics.probMaxProfit.toFixed(1)}%`} sub={`±1σ ${fmtNum(metrics.expectedMove1sd, 0)} by expiry`} />
            <Metric label="Expected P&L" value={fmtINR(metrics.expectedValueSmile ?? metrics.expectedValue)} tone={(metrics.expectedValueSmile ?? metrics.expectedValue) >= 0 ? "up" : "down"} sub={metrics.expectedValueSmile !== null ? `smile-implied · flat ATM ${fmtINR(metrics.expectedValue)}` : "lognormal at ATM IV"} hint="Expected expiry P&L under the risk-neutral distribution implied by the option smile (flat ATM-vol lognormal shown for comparison). Near zero for trades entered at market prices: it measures pricing edge against the model, not a forecast. The gap to the flat figure is what the skew is charging for the wings." />
            <Metric label={metrics.netPremium >= 0 ? "Net credit" : "Net debit"} value={fmtINR(Math.abs(metrics.netPremium))} tone={metrics.netPremium >= 0 ? "up" : "down"} sub={`MTM now ${fmtINR(metrics.currentPnl)}`} />
            <Metric label="Margin (est.)" value={fmtINR(metrics.margin.total)} sub={`SPAN ${fmtINR(metrics.margin.span)} · ELM ${fmtINR(metrics.margin.exposure)}`} />
            <Metric label="Hedge benefit" value={metrics.margin.unhedged > metrics.margin.total ? fmtINR(metrics.margin.unhedged - metrics.margin.total) : "–"} sub={`unhedged ${fmtINR(metrics.margin.unhedged)}`} />
            <Metric label="Return on margin" value={metrics.returnOnMargin === null ? "–" : fmtPct(metrics.returnOnMargin, 1, false)} sub="max profit ÷ margin" />
            <Metric label="Charges (round trip)" value={charges ? fmtINR(charges.roundTrip.total) : "–"} tone="warn" sub={charges ? `entry ${fmtINR(charges.entry.total)}` : undefined} />
            <Metric label="Net Δ / Θ / Vega" value={`${fmtNum(metrics.greeks.delta, 0)}`} sub={`Θ ${fmtINR(metrics.greeks.theta)}/day · V ${fmtINR(metrics.greeks.vega)}/pt`} />
          </div>
        )}

        <Panel
          title="Analysis"
          right={<Tabs label="Analysis view" value={tab} onChange={setTab} options={[{ value: "payoff", label: "Payoff" }, { value: "table", label: "Table" }, { value: "scenario", label: "Scenarios" }, { value: "greeks", label: "Greeks" }, { value: "optimizer", label: "Optimizer" }]} />}
        >
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[12px] mb-1">
            <label className="flex items-center gap-2">Target date
              <input type="range" min={0} max={maxDays} value={targetDays} onChange={(e) => setWhatIf({ targetDays: Number(e.target.value) })} className="w-36" aria-label="Days from today" />
              <span className="mono w-14">T+{targetDays}d</span>
            </label>
            <label className="flex items-center gap-2">IV shift
              <input type="range" min={-10} max={10} step={0.5} value={whatIf.ivShift} onChange={(e) => setWhatIf({ ivShift: Number(e.target.value) })} className="w-28" aria-label="IV shift in vol points" />
              <span className={clsx("mono w-14", signClass(whatIf.ivShift))}>{whatIf.ivShift > 0 ? "+" : ""}{whatIf.ivShift} pts</span>
            </label>
            <label className="flex items-center gap-2">Spot <input className="input mono w-24" type="number" min={0} value={whatIf.spotOverride ?? ""} placeholder={fmtNum(chain.spot, 0)} onChange={(e) => setWhatIf({ spotOverride: e.target.value && Number(e.target.value) > 0 ? Number(e.target.value) : undefined })} /></label>
            <label className="flex items-center gap-2">Target <input className="input mono w-24" type="number" min={0} value={targetPrice ?? ""} placeholder="click chart" onChange={(e) => setTargetPrice(e.target.value && Number(e.target.value) > 0 ? Number(e.target.value) : undefined)} /></label>
            <label className="flex items-center gap-2">Rate % <input className="input mono w-16" type="number" min={0} max={20} step={0.25} value={whatIf.rate} onChange={(e) => setWhatIf({ rate: Math.min(20, Math.max(0, Number(e.target.value) || 0)) })} /></label>
            {(whatIf.ivShift !== 0 || whatIf.targetDays !== 0 || whatIf.spotOverride !== undefined) && <button className="btn" onClick={() => setWhatIf({ ivShift: 0, targetDays: 0, spotOverride: undefined })}>Reset what-if</button>}
            <span className="text-muted">ATM IV {fmtNum(model.iv, 1)}%</span>
          </div>

          {!legs.length && tab !== "optimizer" ? (
            <div className="text-muted text-center py-10 text-[12.5px] flex flex-col items-center gap-3">
              <div>Add legs or pick a template to see the payoff.</div>
              <button className="btn btn-accent" onClick={() => setTab("optimizer")}>Find strategies for a target →</button>
            </div>
          ) : tab === "payoff" && curves ? (
            <>
              <PayoffChart data={curves.payoff} spot={spot} breakevens={metrics?.breakevens ?? []} targetPrice={targetPrice} sd1={metrics?.expectedMove1sd} onPickTarget={setTargetPrice} />
              <div className="text-[11px] text-muted flex flex-wrap gap-x-4">
                <span><b className="text-text">White</b>: at nearest expiry</span><span><b className="text-accent">Blue</b>: on T+{targetDays}d with IV {whatIf.ivShift >= 0 ? "+" : ""}{whatIf.ivShift}</span><span>Shaded bands: ±1σ and ±2σ</span><span>Click the chart to set a target price.</span>
              </div>
            </>
          ) : tab === "table" && curves ? (
            <div className="overflow-auto max-h-[380px]">
              <table className="tbl">
                <thead><tr><th>Spot</th><th>% move</th><th>P&amp;L on T+{targetDays}d</th><th>P&amp;L at expiry</th></tr></thead>
                <tbody>
                  {curves.table.map((r) => (
                    <tr key={r.spot} className={clsx(Math.abs(r.spot - spot) < spot * 0.004 && "bg-panel2")}>
                      <td className="mono">{fmtNum(r.spot, 0)}</td>
                      <td className={clsx("mono", signClass(r.spot - spot))}>{fmtPct(((r.spot - spot) / spot) * 100, 1)}</td>
                      <td className={clsx("mono", signClass(r.target))}>{fmtINR(r.target)}</td>
                      <td className={clsx("mono", signClass(r.expiry))}>{fmtINR(r.expiry)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : tab === "scenario" && curves?.scenario ? (
            <ScenarioHeatmap grid={curves.scenario.grid} spots={curves.scenario.spots} days={curves.scenario.days} spot={spot} />
          ) : tab === "greeks" && curves && metrics ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="md:col-span-2 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
                <Metric label="Delta" value={fmtNum(metrics.greeks.delta, 1)} sub="₹ per 1-pt move" />
                <Metric label="Gamma" value={fmtNum(metrics.greeks.gamma, 3)} sub="Δ per 1-pt move" />
                <Metric label="Theta" value={fmtINR(metrics.greeks.theta)} sub="per calendar day" tone={metrics.greeks.theta >= 0 ? "up" : "down"} />
                <Metric label="Vega" value={fmtINR(metrics.greeks.vega)} sub="per 1 vol pt" />
                <Metric label="Rho" value={fmtINR(metrics.greeks.rho)} sub="per 1% rate" />
                <Metric label="Vanna" value={fmtNum(metrics.greeks.vanna, 1)} sub="Δ per 1 vol pt" />
                <Metric label="Volga" value={fmtINR(metrics.greeks.volga)} sub="vega per 1 vol pt" />
                <Metric label="Charm" value={fmtNum(metrics.greeks.charm, 1)} sub="Δ decay per day" />
              </div>
              {(["delta", "gamma", "theta", "vega"] as const).map((k, i) => (
                <div key={k}><div className="text-muted text-[11px] uppercase mb-1">{k} vs spot (T+{targetDays}d)</div><GreeksChart data={curves.greeks} spot={spot} keyName={k} color={["#38bdf8", "#22c55e", "#f5a524", "#a78bfa"][i]} /></div>
              ))}
            </div>
          ) : tab === "optimizer" ? (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-3 text-[12px]">
                <Tabs label="Market view" value={optView} onChange={setOptView} options={[{ value: "Any", label: "Any view" }, ...VIEWS.map((v) => ({ value: v, label: v }))]} />
                <Tabs label="Objective" value={objective} onChange={setObjective} options={[{ value: "balanced", label: "Balanced", title: "POP, reward:risk, target P&L and EV/margin" }, { value: "pop", label: "Max POP" }, { value: "target", label: "Best at target" }, { value: "ev", label: "EV / margin" }]} />
                <Toggle checked={definedOnly} onChange={setDefinedOnly} label="Defined risk only" />
                <label className="flex items-center gap-2">Max loss ₹ <input className="input mono w-24" type="number" min={0} step={1000} value={lossBudget ?? ""} placeholder="any" onChange={(e) => setLossBudget(e.target.value && Number(e.target.value) > 0 ? Number(e.target.value) : undefined)} /></label>
              </div>
              <div className="text-muted text-[11.5px]">Target {fmtNum(targetPrice ?? chain.spot, 0)} ({fmtPct((((targetPrice ?? chain.spot) - chain.spot) / chain.spot) * 100, 1)}) on T+{targetDays}d. Each template is tried at four strike widths scaled to the expected move; {opt.length} candidates shown.</div>
              <div className="overflow-auto max-h-[420px]">
                <table className="tbl">
                  <thead><tr><th>Strategy</th><th>Legs</th><th>POP</th><th title="Expected expiry P&L under the smile-implied distribution">EV</th><th>R:R</th><th>Max profit</th><th>Max loss</th><th>@ target T+{targetDays}</th><th>@ target expiry</th><th>Margin</th><th>Score</th><th></th></tr></thead>
                  <tbody>
                    {opt.map((r) => (
                      <tr key={r.key}>
                        <td>{r.name}</td>
                        <td className="text-muted text-[11px] !text-left">{describeLegs(r.strategy.legs)}</td>
                        <td className="mono">{r.pop.toFixed(0)}%</td>
                        <td className={clsx("mono", signClass(r.expectedValue))}>{fmtINR(r.expectedValue)}</td>
                        <td className="mono">{r.rewardRisk === null ? "–" : r.rewardRisk.toFixed(2)}</td>
                        <td className="mono text-up">{fmtINR(r.maxProfit)}</td>
                        <td className="mono text-down">{fmtINR(r.maxLoss)}</td>
                        <td className={clsx("mono", signClass(r.pnlAtTargetPrice))}>{fmtINR(r.pnlAtTargetPrice)}</td>
                        <td className={clsx("mono", signClass(r.pnlAtTargetExpiry))}>{fmtINR(r.pnlAtTargetExpiry)}</td>
                        <td className="mono">{fmtINR(r.margin)}</td>
                        <td className="mono">{(r.score * 100).toFixed(0)}</td>
                        <td><button className="btn" onClick={() => { setLegs(r.strategy.legs.map(fill)); setTab("payoff"); }}>Load</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!opt.length && <div className="text-muted text-center py-6 text-[12px]">No strategy meets these filters. Loosen the max-loss budget or the risk filter.</div>}
              </div>
            </div>
          ) : null}
          {metrics && <div className="text-[11px] text-muted mt-1">{metrics.margin.note}</div>}
        </Panel>
      </div>

      <div className="col-span-12 xl:col-span-3 flex flex-col gap-3 min-w-0">
        <Panel title="Templates" right={<span className="text-[11px] text-muted">{TEMPLATES.length} structures</span>}>
          <Tabs label="Template view" value={tplView} onChange={setTplView} options={VIEWS.map((v) => ({ value: v, label: v }))} />
          <ul className="flex flex-col gap-1">
            {TEMPLATES.filter((t) => t.view === tplView).map((t) => {
              const unavailable = t.multiExpiry && !nextExpiry;
              return (
                <li key={t.id}>
                  <button className="w-full text-left px-2 py-1.5 rounded-md hover:bg-panel2 border border-transparent hover:border-border disabled:opacity-40" disabled={unavailable} onClick={() => applyTemplate(t.id)} title={unavailable ? "Needs a second expiry" : t.description}>
                    <div className="flex items-center gap-2 text-[12.5px]">
                      <span className="flex-1">{t.name}</span>
                      {t.multiExpiry && <span className="chip bg-violet/15 text-violet">2 expiries</span>}
                      <span className={clsx("chip", t.risk === "defined" ? "bg-up/10 text-up" : "bg-down/10 text-down")}>{t.risk === "defined" ? "defined" : "open risk"}</span>
                    </div>
                    <div className="text-[11px] text-muted leading-snug">{t.description}</div>
                  </button>
                </li>
              );
            })}
          </ul>
        </Panel>
        {charges && (
          <Panel title="Charges" right={<label className="text-[11px] text-muted flex items-center gap-1">Brokerage/order ₹<input className="input mono w-14" type="number" min={0} max={1000} value={brokerage} onChange={(e) => setBrokerage(Number(e.target.value) || 0)} /></label>}>
            <ChargesCard {...charges} />
          </Panel>
        )}
        <Panel title="Saved strategies">
          {!saved.length ? <div className="text-muted text-[12px]">Nothing saved yet. Saved strategies stay in this browser.</div> : (
            <ul className="flex flex-col gap-1">
              {saved.map((s, i) => (
                <li key={s.savedAt} className="flex items-center gap-2 text-[12px]">
                  <button className="text-left flex-1 hover:text-accent truncate" onClick={() => loadStrategy(i)} title={describeLegs(s.legs)}><b>{s.name}</b> <span className="text-muted">{s.symbol} · {s.legs.length} legs</span></button>
                  <button className="text-muted hover:text-down" onClick={() => deleteStrategy(i)} aria-label={`Delete ${s.name}`}>✕</button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Method">
          <ul className="text-[11.5px] text-muted list-disc pl-4 space-y-1">
            <li>Options are priced with Black-76 on each expiry&apos;s forward (same-expiry futures, else put-call parity), so weekly and monthly legs carry the right basis.</li>
            <li>Max profit, max loss and breakevens are exact for single-expiry structures; calendars are solved numerically at the near expiry.</li>
            <li>Margin is a 16-scenario SPAN-style estimate plus exposure margin (2%/3% index, 3.5%/5.25% stock, +2% on expiry day for short index options). Brokers differ by about ±15%.</li>
          </ul>
        </Panel>
      </div>
    </div>
  );
}
