"use client";
import { useMemo, useState } from "react";
import clsx from "clsx";
import { useChain } from "@/hooks/useData";
import { useStore } from "@/store/useStore";
import { Empty, Metric, Panel, Tabs } from "@/components/ui";
import { LegsEditor } from "@/components/builder/LegsEditor";
import { PayoffChart } from "@/components/builder/PayoffChart";
import { GreeksChart } from "@/components/builder/GreeksChart";
import { chartRangePct, computeMetrics, greeksCurve, payoffCurve, payoffTable } from "@/lib/strategy/payoff";
import { instantiateTemplate, TEMPLATES, type View } from "@/lib/strategy/templates";
import { optimize } from "@/lib/strategy/optimizer";
import { atmIV } from "@/lib/analytics/vol";
import type { Strategy } from "@/lib/strategy/types";
import { fmtINR, fmtNum, fmtPct, signClass } from "@/lib/format";
import { daysToExpiry } from "@/lib/pricing/black76";

export default function BuilderPage() {
  const { data: chain, error } = useChain();
  const legs = useStore((s) => s.legs);
  const setLegs = useStore((s) => s.setLegs);
  const whatIf = useStore((s) => s.whatIf);
  const setWhatIf = useStore((s) => s.setWhatIf);
  const saved = useStore((s) => s.savedStrategies);
  const saveStrategy = useStore((s) => s.saveStrategy);
  const loadStrategy = useStore((s) => s.loadStrategy);
  const deleteStrategy = useStore((s) => s.deleteStrategy);

  const [targetPrice, setTargetPrice] = useState<number | undefined>();
  const [view, setView] = useState<"payoff" | "table" | "greeks" | "optimizer">("payoff");
  const [optView, setOptView] = useState<View | "Any">("Any");
  const [saveName, setSaveName] = useState("");

  const strategy: Strategy | undefined = chain ? { symbol: chain.symbol, lotSize: chain.lotSize, legs } : undefined;
  const spot = whatIf.spotOverride ?? chain?.spot ?? 0;
  const iv = chain ? atmIV(chain) : NaN;
  const maxDays = chain ? Math.max(0, Math.floor(daysToExpiry(legs[0]?.expiry ?? chain.expiry))) : 0;

  const metrics = useMemo(() => (strategy && chain && legs.length ? computeMetrics(strategy, spot, isFinite(iv) ? iv : 15, chain.isIndex, whatIf) : undefined), [strategy, chain, legs.length, spot, iv, whatIf]);
  const rangePct = chartRangePct(spot, isFinite(iv) ? iv : 15, maxDays || 1);
  const curve = useMemo(() => (strategy && legs.length ? payoffCurve(strategy, spot, whatIf, new Date(), 161, rangePct) : []), [strategy, legs.length, spot, whatIf, rangePct]);
  const gcurve = useMemo(() => (strategy && legs.length ? greeksCurve(strategy, spot, whatIf, new Date(), 81, rangePct) : []), [strategy, legs.length, spot, whatIf, rangePct]);
  const table = useMemo(() => {
    if (!strategy || !legs.length) return [];
    const step = (spot * rangePct) / 10;
    const levels = Array.from({ length: 21 }, (_, i) => Math.round(spot + (i - 10) * step));
    return payoffTable(strategy, levels, whatIf);
  }, [strategy, legs.length, spot, whatIf, rangePct]);
  const opt = useMemo(() => (chain && view === "optimizer" ? optimize(chain, optView, targetPrice ?? chain.spot, whatIf.targetDays, isFinite(iv) ? iv : 15, whatIf, chain.expiries[1]) : []), [chain, view, optView, targetPrice, whatIf, iv]);

  if (error) return <Empty>Could not load chain: {error}</Empty>;
  if (!chain) return <Empty>Loading option chain…</Empty>;

  const applyTemplate = (id: string) => {
    const t = TEMPLATES.find((x) => x.id === id);
    if (!t) return;
    setLegs(instantiateTemplate(t, chain, chain.expiries[1]));
  };

  return (
    <div className="grid grid-cols-12 gap-3">
      <div className="col-span-12 xl:col-span-9 flex flex-col gap-3">
        <Panel title={`Legs · ${chain.symbol}`} right={
          <div className="flex items-center gap-2">
            <input className="input w-36" placeholder="Save as…" value={saveName} onChange={(e) => setSaveName(e.target.value)} />
            <button className="btn" disabled={!legs.length || !saveName} onClick={() => { saveStrategy(saveName); setSaveName(""); }}>Save</button>
          </div>
        }>
          <LegsEditor chain={chain} />
        </Panel>

        {metrics && (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
            <Metric label="Max profit" value={fmtINR(metrics.maxProfit)} tone="up" />
            <Metric label="Max loss" value={fmtINR(metrics.maxLoss)} tone="down" />
            <Metric label="Breakevens" value={metrics.breakevens.length ? metrics.breakevens.map((b) => fmtNum(b, 0)).join(" / ") : "–"} />
            <Metric label="Prob. of profit" value={`${metrics.pop.toFixed(1)}%`} sub={`±1σ ${fmtNum(metrics.expectedMove1sd, 0)} by expiry`} tone="accent" />
            <Metric label="Reward : Risk" value={metrics.rewardRisk === null ? "–" : `${metrics.rewardRisk.toFixed(2)} : 1`} />
            <Metric label={metrics.netPremium >= 0 ? "Net credit" : "Net debit"} value={fmtINR(Math.abs(metrics.netPremium))} tone={metrics.netPremium >= 0 ? "up" : "down"} />
            <Metric label="Margin (est.)" value={fmtINR(metrics.margin.total)} sub={`SPAN ${fmtINR(metrics.margin.span)} · ELM ${fmtINR(metrics.margin.exposure)}`} />
            <Metric label="Return on margin" value={metrics.returnOnMargin === null ? "–" : fmtPct(metrics.returnOnMargin, 1, false)} sub={`MTM now ${fmtINR(metrics.currentPnl)}`} />
          </div>
        )}

        <Panel
          title="Payoff"
          right={<Tabs value={view} onChange={setView} options={[{ value: "payoff", label: "Graph" }, { value: "table", label: "Table" }, { value: "greeks", label: "Greeks" }, { value: "optimizer", label: "Optimizer" }]} />}
        >
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[12px] mb-1">
            <label className="flex items-center gap-2">Target date <input type="range" min={0} max={maxDays} value={Math.min(whatIf.targetDays, maxDays)} onChange={(e) => setWhatIf({ targetDays: Number(e.target.value) })} className="w-40 accent-sky-400" /> <span className="mono w-16">T+{Math.min(whatIf.targetDays, maxDays)}d</span></label>
            <label className="flex items-center gap-2">IV shift <input type="range" min={-10} max={10} step={0.5} value={whatIf.ivShift} onChange={(e) => setWhatIf({ ivShift: Number(e.target.value) })} className="w-32 accent-sky-400" /> <span className={clsx("mono w-14", signClass(whatIf.ivShift))}>{whatIf.ivShift > 0 ? "+" : ""}{whatIf.ivShift} pts</span></label>
            <label className="flex items-center gap-2">Spot <input className="input mono w-24" type="number" value={whatIf.spotOverride ?? ""} placeholder={fmtNum(chain.spot, 0)} onChange={(e) => setWhatIf({ spotOverride: e.target.value ? Number(e.target.value) : undefined })} /></label>
            <label className="flex items-center gap-2">Target price <input className="input mono w-24" type="number" value={targetPrice ?? ""} placeholder="click chart" onChange={(e) => setTargetPrice(e.target.value ? Number(e.target.value) : undefined)} /></label>
            <label className="flex items-center gap-2">Rate % <input className="input mono w-16" type="number" step={0.25} value={whatIf.rate} onChange={(e) => setWhatIf({ rate: Number(e.target.value) || 0 })} /></label>
            <span className="text-muted">ATM IV {isFinite(iv) ? iv.toFixed(1) : "–"}% · <span className="text-text">white</span> = expiry, <span className="text-accent">blue</span> = target date</span>
          </div>

          {!legs.length && view !== "optimizer" ? <Empty>Add legs to see the payoff — or open the Optimizer tab to get ranked strategies for a target.</Empty> : view === "payoff" ? (
            <PayoffChart data={curve} spot={spot} breakevens={metrics?.breakevens ?? []} targetPrice={targetPrice} sd1={metrics?.expectedMove1sd} onPickTarget={setTargetPrice} />
          ) : view === "table" ? (
            <div className="overflow-auto max-h-[360px]">
              <table className="tbl">
                <thead><tr><th>Spot</th><th>% move</th><th>P&amp;L on T+{whatIf.targetDays}d</th><th>P&amp;L at expiry</th></tr></thead>
                <tbody>
                  {table.map((r) => (
                    <tr key={r.spot} className={clsx(Math.abs(r.spot - spot) < spot * 0.005 && "bg-panel2")}>
                      <td className="mono">{fmtNum(r.spot, 0)}</td>
                      <td className={clsx("mono", signClass(r.spot - spot))}>{fmtPct(((r.spot - spot) / spot) * 100, 1)}</td>
                      <td className={clsx("mono", signClass(r.target))}>{fmtINR(r.target)}</td>
                      <td className={clsx("mono", signClass(r.expiry))}>{fmtINR(r.expiry)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : view === "greeks" ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {metrics && (
                <div className="md:col-span-2 grid grid-cols-5 gap-2">
                  <Metric label="Delta" value={fmtNum(metrics.greeks.delta, 1)} sub="₹ per 1pt move" />
                  <Metric label="Gamma" value={fmtNum(metrics.greeks.gamma, 3)} sub="Δ change per 1pt" />
                  <Metric label="Theta" value={fmtNum(metrics.greeks.theta, 0)} sub="₹ per calendar day" tone={metrics.greeks.theta >= 0 ? "up" : "down"} />
                  <Metric label="Vega" value={fmtNum(metrics.greeks.vega, 0)} sub="₹ per 1 vol pt" />
                  <Metric label="Rho" value={fmtNum(metrics.greeks.rho, 0)} sub="₹ per 1% rate" />
                </div>
              )}
              {(["delta", "theta", "vega", "gamma"] as const).map((k, i) => (
                <div key={k}><div className="text-muted text-[11px] uppercase mb-1">{k} vs spot</div><GreeksChart data={gcurve} spot={spot} keyName={k} color={["#38bdf8", "#f59e0b", "#a78bfa", "#22c55e"][i]} /></div>
              ))}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-3 text-[12px]">
                <span className="text-muted">View</span>
                <Tabs value={optView} onChange={setOptView} options={[{ value: "Any", label: "Any" }, { value: "Bullish", label: "Bullish" }, { value: "Bearish", label: "Bearish" }, { value: "Neutral", label: "Neutral" }, { value: "Volatile", label: "Volatile" }]} />
                <span className="text-muted">Target {fmtNum(targetPrice ?? chain.spot, 0)} on T+{whatIf.targetDays}d · ranked by POP, reward:risk and P&amp;L at target</span>
              </div>
              <div className="overflow-auto max-h-[380px]">
                <table className="tbl">
                  <thead><tr><th>Strategy</th><th>Legs</th><th>POP</th><th>R:R</th><th>Max profit</th><th>Max loss</th><th>P&amp;L @ target (T+{whatIf.targetDays})</th><th>P&amp;L @ target (expiry)</th><th>Margin</th><th>Score</th><th></th></tr></thead>
                  <tbody>
                    {opt.map((r) => (
                      <tr key={r.templateId}>
                        <td>{r.name}</td>
                        <td className="text-muted text-[11px]">{r.strategy.legs.map((l) => `${l.side[0]} ${l.lots > 1 ? l.lots + "x " : ""}${l.instrument === "FUT" ? "FUT" : l.strike + l.instrument}`).join(", ")}</td>
                        <td className="mono">{r.pop.toFixed(0)}%</td>
                        <td className="mono">{r.rewardRisk === null ? "–" : r.rewardRisk.toFixed(2)}</td>
                        <td className="mono text-up">{fmtINR(r.maxProfit)}</td>
                        <td className="mono text-down">{fmtINR(r.maxLoss)}</td>
                        <td className={clsx("mono", signClass(r.pnlAtTargetPrice))}>{fmtINR(r.pnlAtTargetPrice)}</td>
                        <td className={clsx("mono", signClass(r.pnlAtTargetExpiry))}>{fmtINR(r.pnlAtTargetExpiry)}</td>
                        <td className="mono">{fmtINR(r.margin)}</td>
                        <td className="mono">{(r.score * 100).toFixed(0)}</td>
                        <td><button className="btn" onClick={() => { setLegs(r.strategy.legs); setView("payoff"); }}>Load</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {metrics && <div className="text-[11px] text-muted">{metrics.margin.note} POP assumes lognormal prices at ATM IV.</div>}
        </Panel>
      </div>

      <div className="col-span-12 xl:col-span-3 flex flex-col gap-3">
        <Panel title="Templates">
          {(["Bullish", "Bearish", "Neutral", "Volatile"] as View[]).map((v) => (
            <div key={v}>
              <div className="text-[11px] text-muted mt-1 mb-1">{v}</div>
              <div className="flex flex-wrap gap-1">
                {TEMPLATES.filter((t) => t.view === v).map((t) => (
                  <button key={t.id} className="btn text-[11px]" title={t.description} onClick={() => applyTemplate(t.id)}>{t.name}</button>
                ))}
              </div>
            </div>
          ))}
        </Panel>
        <Panel title="Saved strategies">
          {!saved.length ? <div className="text-muted text-[12px]">Nothing saved yet.</div> : (
            <ul className="flex flex-col gap-1">
              {saved.map((s, i) => (
                <li key={s.savedAt} className="flex items-center gap-2 text-[12px]">
                  <button className="text-left flex-1 hover:text-accent" onClick={() => loadStrategy(i)}><b>{s.name}</b> <span className="text-muted">{s.symbol} · {s.legs.length} legs</span></button>
                  <button className="text-muted hover:text-down" onClick={() => deleteStrategy(i)}>✕</button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Reading the numbers">
          <ul className="text-[11.5px] text-muted list-disc pl-4 space-y-1">
            <li>Target-date curve reprices every leg with Black-76 at remaining time and shifted IV; futures legs track spot.</li>
            <li>Margin is a SPAN-style 16-scenario estimate plus ELM; brokers add buffers and expiry-day margins.</li>
            <li>Click the payoff chart to set a target price; the optimizer ranks templates for that target.</li>
          </ul>
        </Panel>
      </div>
    </div>
  );
}
