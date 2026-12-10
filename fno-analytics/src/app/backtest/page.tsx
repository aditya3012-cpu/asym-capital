"use client";
import { useMemo, useState } from "react";
import clsx from "clsx";
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis, Legend } from "recharts";
import { useChain, useHistory } from "@/hooks/useData";
import { useStore } from "@/store/useStore";
import { Empty, ErrorNote, Metric, Notice, PageLoading, Panel, Tabs, axisTick, gridStroke, tooltipStyle } from "@/components/ui";
import { SourceBadge } from "@/components/Shell";
import { INDEX_SYMBOLS } from "@/lib/constants";
import { fmtINR, fmtNum, signClass } from "@/lib/format";
import { runBacktest } from "@/lib/strategy/backtest";
import { strikeStep, TEMPLATES } from "@/lib/strategy/templates";

const SINGLE = TEMPLATES.filter((t) => !t.multiExpiry);
const DTE = [
  { value: "7", label: "7d" },
  { value: "14", label: "14d" },
  { value: "30", label: "30d" },
] as const;
type Dte = (typeof DTE)[number]["value"];

export default function BacktestPage() {
  const symbol = useStore((s) => s.symbol);
  const ratePct = useStore((s) => s.whatIf.rate);
  const brokerage = useStore((s) => s.brokeragePerOrder);
  const { data: hist, error, refresh } = useHistory(symbol);
  const { data: chain } = useChain();

  const [templateId, setTemplateId] = useState("iron-condor");
  const [dte, setDte] = useState<Dte>("7");
  const [width, setWidth] = useState(1);
  const [tp, setTp] = useState(50);
  const [sl, setSl] = useState(2);
  const [gap, setGap] = useState(0);

  const histOk = hist && hist.symbol === symbol ? hist : undefined;
  const chainOk = chain && chain.symbol === symbol ? chain : undefined;
  const template = SINGLE.find((t) => t.id === templateId) ?? SINGLE[0];

  const result = useMemo(() => {
    if (!histOk || !chainOk) return undefined;
    return runBacktest(histOk.daily, {
      template,
      dte: Number(dte),
      width,
      lotSize: chainOk.lotSize,
      strikeStep: strikeStep(chainOk),
      isIndex: (INDEX_SYMBOLS as readonly string[]).includes(symbol),
      ratePct,
      takeProfitPct: tp || undefined,
      stopMultiple: sl || undefined,
      gapSessions: gap,
      brokeragePerOrder: brokerage,
    });
  }, [histOk, chainOk, template, dte, width, tp, sl, gap, ratePct, brokerage, symbol]);

  if (error && !histOk) return <ErrorNote detail={error} onRetry={refresh} />;
  if (!histOk || !chainOk || !result) return <PageLoading label="Loading recorded history…" />;

  const s = result.stats;
  const first = histOk.daily[0]?.date, last = histOk.daily.at(-1)?.date;
  const recent = [...result.trades].reverse();

  return (
    <div className="flex flex-col gap-3">
      <Panel title={`Backtest · ${symbol}`} subtitle={first && last ? `${histOk.daily.length} sessions, ${first} → ${last}` : undefined} right={<SourceBadge source={histOk.source} asOf={histOk.asOf} />}>
        <div className="flex flex-wrap items-end gap-x-4 gap-y-3 text-[12.5px]">
          <label className="flex flex-col gap-1">
            <span className="text-muted text-[11px]">Strategy</span>
            <select aria-label="Strategy" className="input min-w-[200px]" value={template.id} onChange={(e) => setTemplateId(e.target.value)}>
              {(["Bullish", "Bearish", "Neutral", "Volatile"] as const).map((v) => (
                <optgroup key={v} label={v}>
                  {SINGLE.filter((t) => t.view === v).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
          <div className="flex flex-col gap-1">
            <span className="text-muted text-[11px]">Days to expiry</span>
            <Tabs label="Days to expiry" value={dte} onChange={setDte} options={DTE.map((d) => ({ value: d.value, label: d.label }))} />
          </div>
          <Select label="Strike width" value={width} onChange={setWidth} options={[[0.5, "½×"], [1, "1×"], [1.5, "1.5×"], [2, "2×"]]} title="Spacing between strikes, in multiples of half the expected move to expiry." />
          <Select label="Take profit" value={tp} onChange={setTp} options={[[0, "Hold"], [25, "25% of max"], [50, "50% of max"], [75, "75% of max"]]} title="Credit trades only: close once this share of the maximum profit is earned." />
          <Select label="Stop loss" value={sl} onChange={setSl} options={[[0, "None"], [1, "1× credit"], [1.5, "1.5× credit"], [2, "2× credit"], [3, "3× credit"]]} title="Credit trades only: close once the loss reaches this multiple of the credit." />
          <Select label="Re-entry" value={gap} onChange={setGap} options={[[0, "Same close"], [1, "Next session"], [5, "After a week"]]} title="When to open the next trade after one closes." />
        </div>
        <p className="text-muted text-[11.5px] mt-3">{template.description}</p>
      </Panel>

      <Notice>
        Model-priced replay: every leg is priced with Black-Scholes at that day&apos;s recorded ATM IV (flat smile, mid prices, no slippage) and
        settled at intrinsic. Targets and stops are checked at each session&apos;s close, so a stop can fill well past its level on a gap. Real fills, skew and gaps inside a session will differ.{histOk.source === "sample" ? " This history is synthetic sample data, so the numbers only illustrate how the tool works." : ""}
      </Notice>

      {result.skipped && !result.trades.length ? (
        <Panel><Empty>{result.skipped}</Empty></Panel>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2">
            <Metric label="Net P&L" value={fmtINR(s.total)} tone={s.total >= 0 ? "up" : "down"} sub={`${s.trades} trades, after charges`} />
            <Metric label="Win rate" value={`${fmtNum(s.winRate, 0)}%`} sub={`avg win ${fmtINR(s.averageWin)}`} />
            <Metric label="Average trade" value={fmtINR(s.average)} tone={s.average >= 0 ? "up" : "down"} sub={`avg loss ${fmtINR(s.averageLoss)}`} />
            <Metric label="Profit factor" value={s.profitFactor === null ? "–" : fmtNum(s.profitFactor, 2)} hint="Gross wins divided by gross losses." />
            <Metric label="Max drawdown" value={fmtINR(-s.maxDrawdown)} tone="down" hint="Largest fall in cumulative P&L from a previous high, trade by trade." />
            <Metric label="Best trade" value={fmtINR(s.bestTrade)} tone="up" sub={<span>worst <span className="text-down">{fmtINR(s.worstTrade)}</span></span>} />
            <Metric label="Return on margin" value={isFinite(s.returnOnMargin) ? `${fmtNum(s.returnOnMargin, 2)}%` : "–"} sub={`per trade · margin ${fmtINR(s.averageMargin)}`} hint="Average P&L per trade over the average estimated SPAN + exposure margin." />
            <Metric label="Sharpe (ann.)" value={s.sharpe === null ? "–" : fmtNum(s.sharpe, 2)} hint="Mean over standard deviation of trade P&L, scaled by trades per year. No risk-free rate is subtracted." />
          </div>

          <Panel title="Equity and drawdown" subtitle="cumulative P&L after charges, per closed trade">
            <div className="h-[260px]" role="img" aria-label="Cumulative backtest P&L and drawdown">
              <ResponsiveContainer>
                <ComposedChart data={result.equity} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" />
                  <XAxis dataKey="date" tick={axisTick} minTickGap={24} />
                  <YAxis tick={axisTick} width={64} tickFormatter={(v) => fmtINR(Number(v))} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v) => fmtINR(Number(v))} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Area dataKey="drawdown" name="Drawdown" stroke="#f87171" fill="#f87171" fillOpacity={0.15} isAnimationActive={false} />
                  <Line dataKey="equity" name="Equity" stroke="#38bdf8" dot={false} strokeWidth={2} isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </Panel>

          <Panel title="Trades" subtitle="most recent first">
            <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
              <table className="w-full text-[12px] tabular-nums">
                <thead className="text-muted sticky top-0 bg-panel">
                  <tr className="text-right">
                    <th className="text-left py-1.5 pr-2 font-medium">Entry</th>
                    <th className="text-left pr-2 font-medium">Exit</th>
                    <th className="text-left pr-2 font-medium">Strikes</th>
                    <th className="pr-2 font-medium">Spot in → out</th>
                    <th className="pr-2 font-medium">IV</th>
                    <th className="pr-2 font-medium">Premium</th>
                    <th className="pr-2 font-medium">Charges</th>
                    <th className="pr-2 font-medium">Net P&amp;L</th>
                    <th className="text-left font-medium">Exit</th>
                  </tr>
                </thead>
                <tbody>
                  {recent.map((t) => (
                    <tr key={t.entryDate} className="border-t border-border/60 text-right">
                      <td className="text-left py-1 pr-2 whitespace-nowrap">{t.entryDate}</td>
                      <td className="text-left pr-2 whitespace-nowrap">{t.exitDate}</td>
                      <td className="text-left pr-2 whitespace-nowrap text-muted">
                        {t.legs.filter((l) => l.instrument !== "FUT").map((l) => `${l.side === "BUY" ? "+" : "−"}${l.lots > 1 ? l.lots : ""}${l.strike}${l.instrument === "CE" ? "C" : "P"}`).join(" ") || "FUT"}
                      </td>
                      <td className="pr-2 whitespace-nowrap">{fmtNum(t.entrySpot, 0)} → {fmtNum(t.exitSpot, 0)}</td>
                      <td className="pr-2">{fmtNum(t.entryIv, 1)}%</td>
                      <td className={clsx("pr-2", signClass(t.premium))}>{fmtINR(t.premium)}</td>
                      <td className="pr-2 text-muted">{fmtINR(t.charges)}</td>
                      <td className={clsx("pr-2 font-medium", signClass(t.pnl))}>{fmtINR(t.pnl)}</td>
                      <td className="text-left">
                        <span className={clsx("chip", t.reason === "target" ? "text-up" : t.reason === "stop" ? "text-down" : "text-muted")}>{t.reason === "target" ? "Target" : t.reason === "stop" ? "Stop" : "Expiry"}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </>
      )}
    </div>
  );
}

function Select({ label, value, onChange, options, title }: { label: string; value: number; onChange: (v: number) => void; options: [number, string][]; title?: string }) {
  return (
    <label className="flex flex-col gap-1" title={title}>
      <span className="text-muted text-[11px]">{label}</span>
      <select aria-label={label} className="input" value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}
