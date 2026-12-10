"use client";
import { useMemo, useState } from "react";
import clsx from "clsx";
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis, ZAxis, ReferenceLine } from "recharts";
import { useFutures, useUniverse } from "@/hooks/useData";
import { useStore } from "@/store/useStore";
import { Empty, Metric, Panel, tooltipStyle } from "@/components/ui";
import { SourceBadge } from "@/components/Shell";
import { futuresAnalytics } from "@/lib/analytics/futures";
import { BUILDUP_COLORS, fmtCompact, fmtNum, fmtPct, signClass } from "@/lib/format";
import type { Buildup, FnoStock } from "@/lib/types";

type SortKey = "symbol" | "pctChange" | "oiPctChange" | "oi";

export default function FuturesPage() {
  const symbol = useStore((s) => s.symbol);
  const setSymbol = useStore((s) => s.setSymbol);
  const { data: ladder, error } = useFutures(symbol);
  const { data: uni } = useUniverse();
  const [filter, setFilter] = useState<Buildup | "All">("All");
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 }>({ k: "oiPctChange", dir: -1 });
  const [q, setQ] = useState("");

  const fa = useMemo(() => (ladder ? futuresAnalytics(ladder) : undefined), [ladder]);

  const stocks = useMemo(() => {
    if (!uni) return [];
    let s = uni.stocks.filter((x) => x.buildup);
    if (filter !== "All") s = s.filter((x) => x.buildup === filter);
    if (q) s = s.filter((x) => x.symbol.includes(q.toUpperCase()));
    return [...s].sort((a, b) => {
      const av = a[sort.k] ?? 0, bv = b[sort.k] ?? 0;
      return (typeof av === "string" ? String(av).localeCompare(String(bv)) : (av as number) - (bv as number)) * sort.dir;
    });
  }, [uni, filter, sort, q]);

  const sectors = useMemo(() => {
    if (!uni) return [];
    const m = new Map<string, { sector: string; n: number; price: number; oi: number; counts: Record<Buildup, number> }>();
    for (const s of uni.stocks) {
      const k = s.sector ?? "Other";
      const e = m.get(k) ?? { sector: k, n: 0, price: 0, oi: 0, counts: { "Long Buildup": 0, "Short Buildup": 0, "Short Covering": 0, "Long Unwinding": 0, Neutral: 0 } };
      e.n++; e.price += s.pctChange; e.oi += s.oiPctChange ?? 0;
      if (s.buildup) e.counts[s.buildup]++;
      m.set(k, e);
    }
    return [...m.values()].map((e) => ({ ...e, price: e.price / e.n, oi: e.oi / e.n })).sort((a, b) => b.price - a.price);
  }, [uni]);

  if (error && !ladder) return <Empty>Could not load futures: {error}</Empty>;

  const th = (k: SortKey, label: string) => (
    <th className="cursor-pointer hover:text-text" onClick={() => setSort((s) => ({ k, dir: s.k === k ? (s.dir === 1 ? -1 : 1) : -1 }))}>{label}{sort.k === k ? (sort.dir === 1 ? " ▲" : " ▼") : ""}</th>
  );

  return (
    <div className="flex flex-col gap-3">
      <Panel title={`Futures ladder · ${symbol}`} right={<SourceBadge source={ladder?.source} asOf={ladder?.asOf} />}>
        {!fa || !ladder ? <Empty>Loading…</Empty> : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2">
              <Metric label="Spot" value={fmtNum(ladder.spot)} />
              <Metric label="Near fut" value={fmtNum(fa.contracts[0]?.ltp)} sub={fa.contracts[0] ? `${fmtPct(fa.contracts[0].pctChange)} · ${fa.contracts[0].buildup}` : undefined} tone={fa.contracts[0] && fa.contracts[0].pctChange >= 0 ? "up" : "down"} />
              <Metric label="Basis (near)" value={fmtNum(fa.contracts[0]?.basis)} sub={fa.contracts[0] ? `${fmtPct(fa.contracts[0].basisPct, 3)} of spot` : undefined} />
              <Metric label="Cost of carry" value={fa.contracts[0] ? fmtPct(fa.contracts[0].carryAnnual, 2, false) : "–"} sub="annualised, near month" tone={fa.contracts[0] && fa.contracts[0].carryAnnual < 3 ? "down" : undefined} />
              <Metric label="Rollover" value={fmtPct(fa.rollover, 1, false)} sub="OI in next + far month" tone="accent" />
              <Metric label="Total fut OI" value={fmtCompact(fa.totalOI)} />
            </div>
            <table className="tbl mt-1">
              <thead><tr><th>Expiry</th><th>Days</th><th>LTP</th><th>Chg %</th><th>Basis</th><th>Carry (ann.)</th><th>OI</th><th>OI chg</th><th>OI %</th><th>Volume</th><th>Buildup</th></tr></thead>
              <tbody>
                {fa.contracts.map((c) => (
                  <tr key={c.expiry}>
                    <td>{c.expiry}</td>
                    <td className="mono">{c.days.toFixed(1)}</td>
                    <td className="mono font-semibold">{fmtNum(c.ltp)}</td>
                    <td className={clsx("mono", signClass(c.pctChange))}>{fmtPct(c.pctChange)}</td>
                    <td className={clsx("mono", signClass(c.basis))}>{fmtNum(c.basis)}</td>
                    <td className="mono">{fmtPct(c.carryAnnual, 2, false)}</td>
                    <td className="mono">{fmtCompact(c.oi)}</td>
                    <td className={clsx("mono", signClass(c.oiChange))}>{fmtCompact(c.oiChange)}</td>
                    <td className={clsx("mono", signClass(c.oiPct))}>{fmtPct(c.oiPct, 1)}</td>
                    <td className="mono text-muted">{fmtCompact(c.volume)}</td>
                    <td><BuildupChip b={c.buildup} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {fa.spreads.length > 0 && (
              <div className="text-[12px] text-muted flex gap-4 flex-wrap">
                Calendar spreads: {fa.spreads.map((s) => <span key={s.pair} className="mono">{s.pair}: <b className="text-text">{fmtNum(s.spread)}</b> ({fmtPct(s.spreadPct, 2)}{s.fwdCarry !== null ? ` · fwd carry ${fmtPct(s.fwdCarry, 2, false)} p.a.` : ""})</span>)}
              </div>
            )}
          </>
        )}
      </Panel>

      <div className="grid grid-cols-12 gap-3">
        <Panel className="col-span-12 lg:col-span-5" title="Buildup breadth — F&O stocks" right={<SourceBadge source={uni?.source} asOf={uni?.asOf} />}>
          {!uni ? <Empty>Loading…</Empty> : (
            <>
              <div className="grid grid-cols-2 gap-2">
                {(["Long Buildup", "Short Covering", "Short Buildup", "Long Unwinding"] as Buildup[]).map((b) => (
                  <button key={b} onClick={() => setFilter(filter === b ? "All" : b)} className={clsx("text-left bg-panel2 border rounded-lg px-3 py-2", filter === b ? "border-accent" : "border-border")}>
                    <div className="text-[10.5px] uppercase text-muted">{b}</div>
                    <div className="mono text-[18px] font-semibold" style={{ color: BUILDUP_COLORS[b] }}>{uni.buildupCounts[b]}</div>
                  </button>
                ))}
              </div>
              <div className="text-[11px] text-muted">Bullish = long buildup + short covering ({uni.buildupCounts["Long Buildup"] + uni.buildupCounts["Short Covering"]}); bearish = short buildup + long unwinding ({uni.buildupCounts["Short Buildup"] + uni.buildupCounts["Long Unwinding"]}). Click a tile to filter the table.</div>
              <div className="text-muted text-[11px] mt-1">Price % vs OI % (each dot a stock)</div>
              <div className="h-[260px]">
                <ResponsiveContainer>
                  <ScatterChart margin={{ top: 6, right: 10, bottom: 4, left: 0 }}>
                    <CartesianGrid stroke="#1f2937" strokeDasharray="3 3" />
                    <XAxis type="number" dataKey="pctChange" name="Price %" tick={{ fontSize: 10, fill: "#9ca3af" }} tickFormatter={(v) => `${v}%`} />
                    <YAxis type="number" dataKey="oiPctChange" name="OI %" tick={{ fontSize: 10, fill: "#9ca3af" }} width={40} tickFormatter={(v) => `${v}%`} />
                    <ZAxis range={[40, 40]} />
                    <ReferenceLine x={0} stroke="#6b7280" />
                    <ReferenceLine y={0} stroke="#6b7280" />
                    <Tooltip contentStyle={tooltipStyle} formatter={(v) => `${fmtNum(Number(v), 2)}%`} labelFormatter={() => ""} content={({ payload }) => {
                      const p = payload?.[0]?.payload as FnoStock | undefined;
                      if (!p) return null;
                      return <div style={tooltipStyle} className="px-2 py-1"><b>{p.symbol}</b><br />Price {fmtPct(p.pctChange)} · OI {fmtPct(p.oiPctChange)}<br />{p.buildup}</div>;
                    }} />
                    <Scatter data={uni.stocks.filter((s) => s.oiPctChange !== undefined)} isAnimationActive={false}>
                      {uni.stocks.filter((s) => s.oiPctChange !== undefined).map((s) => <Cell key={s.symbol} fill={BUILDUP_COLORS[s.buildup ?? "Neutral"]} />)}
                    </Scatter>
                  </ScatterChart>
                </ResponsiveContainer>
              </div>
            </>
          )}
        </Panel>

        <Panel className="col-span-12 lg:col-span-7" title={`F&O futures buildup${filter !== "All" ? ` · ${filter}` : ""}`} right={
          <div className="flex gap-2 items-center">
            <input className="input w-28" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
            {filter !== "All" && <button className="btn" onClick={() => setFilter("All")}>Clear filter</button>}
          </div>
        }>
          <div className="overflow-auto max-h-[480px]">
            <table className="tbl">
              <thead><tr>{th("symbol", "Symbol")}<th>Sector</th><th>Fut</th>{th("pctChange", "Price %")}{th("oi", "OI")}{th("oiPctChange", "OI %")}<th>Buildup</th><th></th></tr></thead>
              <tbody>
                {stocks.map((s) => (
                  <tr key={s.symbol}>
                    <td className="font-semibold">{s.symbol}</td>
                    <td className="text-muted">{s.sector ?? "–"}</td>
                    <td className="mono">{fmtNum(s.futPrice ?? s.last)}</td>
                    <td className={clsx("mono", signClass(s.pctChange))}>{fmtPct(s.pctChange)}</td>
                    <td className="mono">{fmtCompact(s.oi)}</td>
                    <td className={clsx("mono", signClass(s.oiPctChange))}>{fmtPct(s.oiPctChange, 1)}</td>
                    <td>{s.buildup && <BuildupChip b={s.buildup} />}</td>
                    <td><button className="btn text-[11px]" onClick={() => setSymbol(s.symbol)}>Analyse</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>

      <Panel title="Sector roll-up">
        {!sectors.length ? <Empty>Loading…</Empty> : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="h-[240px]">
              <ResponsiveContainer>
                <BarChart data={sectors} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 10 }}>
                  <CartesianGrid stroke="#1f2937" strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" tick={{ fontSize: 10, fill: "#9ca3af" }} tickFormatter={(v) => `${v.toFixed(1)}%`} />
                  <YAxis type="category" dataKey="sector" tick={{ fontSize: 10, fill: "#9ca3af" }} width={90} interval={0} />
                  <ReferenceLine x={0} stroke="#6b7280" />
                  <Tooltip contentStyle={tooltipStyle} formatter={(v) => `${fmtNum(Number(v), 2)}%`} />
                  <Bar dataKey="price" name="Avg price %" isAnimationActive={false}>
                    {sectors.map((s) => <Cell key={s.sector} fill={s.price >= 0 ? "#22c55e" : "#ef4444"} />)}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <table className="tbl">
              <thead><tr><th>Sector</th><th>Stocks</th><th>Avg price %</th><th>Avg OI %</th><th>LB</th><th>SC</th><th>SB</th><th>LU</th></tr></thead>
              <tbody>
                {sectors.map((s) => (
                  <tr key={s.sector}>
                    <td>{s.sector}</td><td className="mono">{s.n}</td>
                    <td className={clsx("mono", signClass(s.price))}>{fmtPct(s.price)}</td>
                    <td className={clsx("mono", signClass(s.oi))}>{fmtPct(s.oi, 1)}</td>
                    <td className="mono" style={{ color: BUILDUP_COLORS["Long Buildup"] }}>{s.counts["Long Buildup"]}</td>
                    <td className="mono" style={{ color: BUILDUP_COLORS["Short Covering"] }}>{s.counts["Short Covering"]}</td>
                    <td className="mono" style={{ color: BUILDUP_COLORS["Short Buildup"] }}>{s.counts["Short Buildup"]}</td>
                    <td className="mono" style={{ color: BUILDUP_COLORS["Long Unwinding"] }}>{s.counts["Long Unwinding"]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

function BuildupChip({ b }: { b: Buildup }) {
  const c = BUILDUP_COLORS[b];
  return <span className="chip" style={{ background: `${c}22`, color: c }}>{b}</span>;
}
