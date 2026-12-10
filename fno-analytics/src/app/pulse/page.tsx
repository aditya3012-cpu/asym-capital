"use client";
import { useMemo } from "react";
import clsx from "clsx";
import { Bar, BarChart, CartesianGrid, Cell, Legend, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useBanList, useFiiDii, useIndices, usePoll, useUniverse } from "@/hooks/useData";
import { useStore } from "@/store/useStore";
import { Empty, Metric, Panel, tooltipStyle } from "@/components/ui";
import { SourceBadge } from "@/components/Shell";
import { ParticipantPanel } from "@/components/pulse/ParticipantPanel";
import { ExpiryCalendar } from "@/components/pulse/ExpiryCalendar";
import { maxPain, pcr } from "@/lib/analytics/oi";
import { atmIV, expectedMove } from "@/lib/analytics/vol";
import { daysToExpiry } from "@/lib/pricing/black76";
import { BUILDUP_COLORS, fmtCompact, fmtNum, fmtPct, signClass } from "@/lib/format";
import type { Buildup, Chain } from "@/lib/types";

export default function PulsePage() {
  const { data: idx } = useIndices();
  const { data: uni } = useUniverse();
  const { data: fii } = useFiiDii();
  const { data: ban } = useBanList();
  const nifty = usePoll<Chain>("/api/chain?symbol=NIFTY", 30_000);
  const bank = usePoll<Chain>("/api/chain?symbol=BANKNIFTY", 30_000);
  const setSymbol = useStore((s) => s.setSymbol);

  const vix = idx?.vix;
  const n50 = idx?.indices.find((i) => i.symbol === "NIFTY");

  const fiiDays = useMemo(() => {
    if (!fii) return [];
    const m = new Map<string, { date: string; fii: number; dii: number }>();
    for (const r of fii.rows) {
      const e = m.get(r.date) ?? { date: r.date, fii: 0, dii: 0 };
      if (r.category === "DII") e.dii = r.netValue; else e.fii = r.netValue;
      m.set(r.date, e);
    }
    return [...m.values()].reverse();
  }, [fii]);

  const movers = useMemo(() => {
    if (!uni) return { gain: [], lose: [], oiUp: [], oiDown: [] };
    const s = [...uni.stocks];
    return {
      gain: [...s].sort((a, b) => b.pctChange - a.pctChange).slice(0, 6),
      lose: [...s].sort((a, b) => a.pctChange - b.pctChange).slice(0, 6),
      oiUp: s.filter((x) => x.oiPctChange !== undefined).sort((a, b) => (b.oiPctChange ?? 0) - (a.oiPctChange ?? 0)).slice(0, 6),
      oiDown: s.filter((x) => x.oiPctChange !== undefined).sort((a, b) => (a.oiPctChange ?? 0) - (b.oiPctChange ?? 0)).slice(0, 6),
    };
  }, [uni]);

  const bullish = uni ? uni.buildupCounts["Long Buildup"] + uni.buildupCounts["Short Covering"] : 0;
  const bearish = uni ? uni.buildupCounts["Short Buildup"] + uni.buildupCounts["Long Unwinding"] : 0;
  const breadthPct = bullish + bearish > 0 ? (bullish / (bullish + bearish)) * 100 : 50;

  return (
    <div className="flex flex-col gap-3">
      <Panel title="Indices" right={<SourceBadge source={idx?.source} asOf={idx?.asOf} />}>
        {!idx ? <Empty>Loading…</Empty> : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {idx.indices.slice(0, 5).map((i) => (
              <button key={i.symbol} className="text-left" onClick={() => setSymbol(i.symbol)}>
                <Metric label={i.name} value={fmtNum(i.last)} sub={<span className={signClass(i.change)}>{i.change > 0 ? "+" : ""}{fmtNum(i.change)} ({fmtPct(i.pctChange)}) · H {fmtNum(i.high, 0)} L {fmtNum(i.low, 0)}</span>} />
              </button>
            ))}
            {vix && <Metric label="India VIX" value={fmtNum(vix.last)} sub={<span className={signClass(-vix.change)}>{vix.change > 0 ? "+" : ""}{fmtNum(vix.change)} ({fmtPct(vix.pctChange)})</span>} tone={vix.last > 18 ? "down" : vix.last < 12 ? "up" : undefined} />}
          </div>
        )}
        {vix && n50 && (
          <div className="text-[12px] text-muted">
            VIX implies a 1σ NIFTY move of <b className="text-text mono">±{fmtNum(n50.last * (vix.last / 100) / Math.sqrt(365), 0)}</b> per day and <b className="text-text mono">±{fmtNum(n50.last * (vix.last / 100) * Math.sqrt(7 / 365), 0)}</b> per week.
            {n50.advances !== undefined && <> · NIFTY 50 breadth: <span className="text-up">{n50.advances} up</span> / <span className="text-down">{n50.declines} down</span></>}
          </div>
        )}
      </Panel>

      <div className="grid grid-cols-12 gap-3">
        <Panel className="col-span-12 lg:col-span-6" title="Index options snapshot">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {[nifty.data, bank.data].map((c) => c && <IndexOptionCard key={c.symbol} chain={c} onOpen={() => setSymbol(c.symbol)} />)}
            {!nifty.data && !bank.data && <Empty>Loading…</Empty>}
          </div>
        </Panel>

        <Panel className="col-span-12 lg:col-span-6" title="F&O buildup breadth" right={<SourceBadge source={uni?.source} asOf={uni?.asOf} />}>
          {!uni ? <Empty>Loading…</Empty> : (
            <>
              <div className="flex items-center gap-3">
                <div className="flex-1 h-3 rounded-full overflow-hidden flex bg-panel2 border border-border">
                  <div style={{ width: `${breadthPct}%`, background: "#22c55e" }} />
                  <div style={{ width: `${100 - breadthPct}%`, background: "#ef4444" }} />
                </div>
                <span className="mono text-[12px]">{breadthPct.toFixed(0)}% bullish</span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {(["Long Buildup", "Short Covering", "Short Buildup", "Long Unwinding"] as Buildup[]).map((b) => (
                  <div key={b} className="bg-panel2 border border-border rounded-lg px-2 py-1.5">
                    <div className="text-[10px] uppercase text-muted">{b}</div>
                    <div className="mono text-[16px] font-semibold" style={{ color: BUILDUP_COLORS[b] }}>{uni.buildupCounts[b]}</div>
                  </div>
                ))}
              </div>
              <div className="text-[12px] text-muted">F&amp;O stocks advancing <span className="text-up">{uni.advances}</span> · declining <span className="text-down">{uni.declines}</span> · unchanged {uni.unchanged}</div>
              <div className="grid grid-cols-2 gap-3">
                <MoverTable title="Top gainers" rows={movers.gain} k="pctChange" onPick={setSymbol} />
                <MoverTable title="Top losers" rows={movers.lose} k="pctChange" onPick={setSymbol} />
                <MoverTable title="OI gainers (fut)" rows={movers.oiUp} k="oiPctChange" onPick={setSymbol} />
                <MoverTable title="OI shedders (fut)" rows={movers.oiDown} k="oiPctChange" onPick={setSymbol} />
              </div>
            </>
          )}
        </Panel>
      </div>

      <div className="grid grid-cols-12 gap-3">
        <Panel className="col-span-12 lg:col-span-8" title="FII / DII net cash activity (₹ crore)" right={<SourceBadge source={fii?.source} asOf={fii?.asOf} />}>
          {!fiiDays.length ? <Empty>Loading…</Empty> : (
            <>
              <div className="h-[240px]">
                <ResponsiveContainer>
                  <BarChart data={fiiDays} margin={{ top: 6, right: 10, bottom: 0, left: 0 }}>
                    <CartesianGrid stroke="#1f2937" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="date" tick={{ fontSize: 10, fill: "#9ca3af" }} />
                    <YAxis tick={{ fontSize: 10, fill: "#9ca3af" }} width={52} tickFormatter={(v) => fmtCompact(v, 0)} />
                    <Tooltip contentStyle={tooltipStyle} formatter={(v) => `₹${fmtNum(Number(v), 0)} cr`} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <ReferenceLine y={0} stroke="#6b7280" />
                    <Bar dataKey="fii" name="FII/FPI net" fill="#38bdf8" isAnimationActive={false} />
                    <Bar dataKey="dii" name="DII net" fill="#a78bfa" isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="text-[12px] text-muted">
                Latest ({fiiDays[fiiDays.length - 1].date}): FII <b className={signClass(fiiDays[fiiDays.length - 1].fii)}>₹{fmtNum(fiiDays[fiiDays.length - 1].fii, 0)} cr</b>, DII <b className={signClass(fiiDays[fiiDays.length - 1].dii)}>₹{fmtNum(fiiDays[fiiDays.length - 1].dii, 0)} cr</b>.
                {" "}Period total: FII <b className={signClass(sum(fiiDays, "fii"))}>₹{fmtNum(sum(fiiDays, "fii"), 0)} cr</b>, DII <b className={signClass(sum(fiiDays, "dii"))}>₹{fmtNum(sum(fiiDays, "dii"), 0)} cr</b>.
              </div>
            </>
          )}
        </Panel>
        <Panel className="col-span-12 lg:col-span-4" title="F&O ban list (MWPL > 95%)" right={<SourceBadge source={ban?.source} asOf={ban?.asOf} />}>
          {!ban ? <Empty>Loading…</Empty> : ban.symbols.length === 0 ? <div className="text-muted text-[12px]">No securities in the ban period today.</div> : (
            <div className="flex flex-wrap gap-1">{ban.symbols.map((s) => <span key={s} className="chip bg-down/15 text-down">{s}</span>)}</div>
          )}
          <div className="text-[11px] text-muted">New positions are not allowed in banned stocks; only reducing existing positions is permitted.</div>
          <SectorHeat />
        </Panel>
      </div>

      <div className="grid grid-cols-12 gap-3">
        <ParticipantPanel className="col-span-12 lg:col-span-8" />
        <ExpiryCalendar className="col-span-12 lg:col-span-4" />
      </div>
    </div>
  );
}

function IndexOptionCard({ chain, onOpen }: { chain: Chain; onOpen: () => void }) {
  const p = pcr(chain);
  const mp = maxPain(chain.rows, chain.lotSize);
  const iv = atmIV(chain);
  const dte = daysToExpiry(chain.expiry);
  const em = expectedMove(chain.spot, iv, dte);
  return (
    <div className="bg-panel2 border border-border rounded-lg p-3 flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <b>{chain.symbol}</b>
        <span className="text-muted text-[11px]">{chain.expiry} · {dte.toFixed(1)}d</span>
      </div>
      <Row k="Spot / Fut" v={`${fmtNum(chain.spot)} / ${fmtNum(chain.futures)}`} />
      <Row k="PCR (OI)" v={fmtNum(p.oi)} cls={p.oi > 1.2 ? "text-up" : p.oi < 0.7 ? "text-down" : ""} />
      <Row k="Max pain" v={`${fmtNum(mp.strike, 0)} (${fmtPct(((mp.strike - chain.spot) / chain.spot) * 100)})`} />
      <Row k="ATM IV" v={`${fmtNum(iv, 1)}%`} />
      <Row k="Expected range (1σ)" v={`${fmtNum(chain.spot - em, 0)} – ${fmtNum(chain.spot + em, 0)}`} />
      <Row k="CE / PE OI chg" v={<><span className="text-down">{fmtCompact(chain.totals.ceOIChange)}</span> / <span className="text-up">{fmtCompact(chain.totals.peOIChange)}</span></>} />
      <button className="btn mt-1 self-start" onClick={onOpen}>Analyse {chain.symbol}</button>
    </div>
  );
}

function Row({ k, v, cls }: { k: string; v: React.ReactNode; cls?: string }) {
  return <div className="flex justify-between text-[12px]"><span className="text-muted">{k}</span><span className={clsx("mono", cls)}>{v}</span></div>;
}

function MoverTable({ title, rows, k, onPick }: { title: string; rows: { symbol: string; pctChange: number; oiPctChange?: number }[]; k: "pctChange" | "oiPctChange"; onPick: (s: string) => void }) {
  return (
    <div>
      <div className="text-[11px] text-muted mb-1">{title}</div>
      <table className="tbl"><tbody>
        {rows.map((r) => (
          <tr key={r.symbol} className="cursor-pointer" onClick={() => onPick(r.symbol)}>
            <td>{r.symbol}</td>
            <td className={clsx("mono", signClass(r[k]))}>{fmtPct(r[k])}</td>
          </tr>
        ))}
      </tbody></table>
    </div>
  );
}

function SectorHeat() {
  const { data: idx } = useIndices();
  const sectors = idx?.indices.filter((i) => !["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "NIFTYNXT50"].includes(i.symbol)) ?? [];
  if (!sectors.length) return null;
  return (
    <div className="mt-2">
      <div className="text-[11px] text-muted mb-1">Sector indices</div>
      <div className="h-[180px]">
        <ResponsiveContainer>
          <BarChart data={sectors} layout="vertical" margin={{ top: 0, right: 10, bottom: 0, left: 10 }}>
            <XAxis type="number" hide />
            <YAxis type="category" dataKey="name" tick={{ fontSize: 10, fill: "#9ca3af" }} width={110} interval={0} />
            <Tooltip contentStyle={tooltipStyle} formatter={(v) => fmtPct(Number(v))} />
            <ReferenceLine x={0} stroke="#6b7280" />
            <Bar dataKey="pctChange" isAnimationActive={false}>{sectors.map((s) => <Cell key={s.symbol} fill={s.pctChange >= 0 ? "#22c55e" : "#ef4444"} />)}</Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

function sum(rows: { fii: number; dii: number }[], k: "fii" | "dii") {
  return rows.reduce((a, r) => a + r[k], 0);
}
