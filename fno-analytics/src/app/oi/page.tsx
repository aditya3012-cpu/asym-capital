"use client";
import { useMemo, useState } from "react";
import clsx from "clsx";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useChain } from "@/hooks/useData";
import { useStore } from "@/store/useStore";
import { Empty, ErrorNote, Metric, PageLoading, Panel, Tabs, tooltipStyle } from "@/components/ui";
import { OIBars, SimpleLine } from "@/components/chain/charts";
import { atmStrike, maxPain, oiChangeLeaders, oiWalls, pcr } from "@/lib/analytics/oi";
import { refPrice } from "@/lib/analytics/vol";
import { strikeStep } from "@/lib/strategy/templates";
import { GexPanel } from "@/components/oi/GexPanel";
import { ExpiryPanels } from "@/components/oi/ExpiryPanels";
import { BUILDUP_COLORS, fmtCompact, fmtNum, fmtPct, signClass } from "@/lib/format";
import type { Buildup } from "@/lib/types";

const COLORS = ["#38bdf8", "#f59e0b", "#a78bfa", "#22c55e", "#ef4444", "#e5e7eb"];
const timeFmt = (v: unknown) => new Date(Number(v)).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });

export default function OIPage() {
  const { data: chain, error } = useChain();
  const history = useStore((s) => s.oiHistory);
  const watch = useStore((s) => s.watchStrikes);
  const toggleWatch = useStore((s) => s.toggleWatchStrike);
  const [side, setSide] = useState<"both" | "CE" | "PE">("both");

  const a = useMemo(() => {
    if (!chain) return undefined;
    const ref = refPrice(chain);
    const atm = atmStrike(chain.rows, ref);
    const idx = chain.rows.findIndex((r) => r.strike === atm);
    const near = chain.rows.slice(Math.max(0, idx - 15), idx + 16);
    const mp = maxPain(chain.rows, chain.lotSize);
    const mpNear = mp.curve.filter((c) => Math.abs(c.strike - ref) < ref * 0.05);
    // buildup distribution by side
    const dist: Record<"CE" | "PE", Record<Buildup, { count: number; oi: number }>> = {
      CE: { "Long Buildup": { count: 0, oi: 0 }, "Short Buildup": { count: 0, oi: 0 }, "Short Covering": { count: 0, oi: 0 }, "Long Unwinding": { count: 0, oi: 0 }, Neutral: { count: 0, oi: 0 } },
      PE: { "Long Buildup": { count: 0, oi: 0 }, "Short Buildup": { count: 0, oi: 0 }, "Short Covering": { count: 0, oi: 0 }, "Long Unwinding": { count: 0, oi: 0 }, Neutral: { count: 0, oi: 0 } },
    };
    for (const r of near) for (const s of ["CE", "PE"] as const) {
      const q = r[s];
      if (q?.buildup) { dist[s][q.buildup].count++; dist[s][q.buildup].oi += Math.abs(q.oiChange); }
    }
    return { atm, near, mp, mpNear, walls: oiWalls(chain.rows, chain.spot, 5), pcr: pcr(chain), leaders: oiChangeLeaders(near, 5), dist, ref };
  }, [chain]);

  const hist = useMemo(() => {
    if (!chain) return [];
    return history.filter((h) => h.symbol === chain.symbol && h.expiry === chain.expiry);
  }, [history, chain]);

  if (error && !chain) return <ErrorNote detail={error} />;
  if (!chain || !a) return <PageLoading label="Loading open interest…" />;

  const strikesToTrack = watch.length ? watch : [a.atm - strikeStep(chain), a.atm, a.atm + strikeStep(chain)];
  const multi = hist.map((h) => {
    const row: Record<string, number> = { t: h.t, spot: h.spot, pcr: h.pcr, ce: h.totals.ce, pe: h.totals.pe };
    for (const k of strikesToTrack) {
      const s = h.strikes[k];
      if (!s) continue;
      row[`${k}`] = side === "CE" ? s.ce : side === "PE" ? s.pe : s.ce + s.pe;
      row[`${k} PE-CE`] = s.pe - s.ce;
    }
    return row;
  });

  const bias = interpretBias(a.pcr.oi, chain.totals.peOIChange, chain.totals.ceOIChange, a.mp.strike, chain.spot);

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        <Metric label="PCR (OI)" value={fmtNum(a.pcr.oi)} sub={`Today’s OI-chg PCR ${isFinite(a.pcr.change) ? fmtNum(a.pcr.change) : "–"} · vol ${fmtNum(a.pcr.vol)}`} tone={a.pcr.oi > 1.2 ? "up" : a.pcr.oi < 0.7 ? "down" : undefined} />
        <Metric label="Max pain" value={fmtNum(a.mp.strike, 0)} sub={`${fmtPct(((a.mp.strike - chain.spot) / chain.spot) * 100)} vs spot`} tone="accent" />
        <Metric label="Call OI added" value={fmtCompact(chain.totals.ceOIChange)} sub={`Total ${fmtCompact(chain.totals.ceOI)} contracts`} hint="Open interest is in contracts (lots), as NSE reports it. Multiply by the lot size for units." tone="down" />
        <Metric label="Put OI added" value={fmtCompact(chain.totals.peOIChange)} sub={`Total ${fmtCompact(chain.totals.peOI)} contracts`} tone="up" />
        <Metric label="Range from OI" value={`${a.walls.support[0]?.strike ?? "–"} – ${a.walls.resistance[0]?.strike ?? "–"}`} sub="Highest PE OI below · CE OI above" />
        <Metric label="OI read" value={bias.label} sub={bias.why} tone={bias.tone} />
      </div>

      <div className="grid grid-cols-12 gap-3">
        <Panel className="col-span-12 lg:col-span-8" title="OI and change in OI by strike">
          <OIBars rows={a.near} spot={chain.spot} field="oi" maxPain={a.mp.strike} height={230} />
          <OIBars rows={a.near} spot={chain.spot} field="oiChange" height={200} />
        </Panel>
        <Panel className="col-span-12 lg:col-span-4" title="Support & resistance from OI">
          <table className="tbl">
            <thead><tr><th>Resistance (CE)</th><th>OI</th><th>Chg</th></tr></thead>
            <tbody>{a.walls.resistance.map((w) => <tr key={w.strike}><td className="mono text-down">{w.strike}</td><td className="mono">{fmtCompact(w.oi)}</td><td className={clsx("mono", signClass(w.oiChange))}>{fmtCompact(w.oiChange)}</td></tr>)}</tbody>
          </table>
          <table className="tbl mt-2">
            <thead><tr><th>Support (PE)</th><th>OI</th><th>Chg</th></tr></thead>
            <tbody>{a.walls.support.map((w) => <tr key={w.strike}><td className="mono text-up">{w.strike}</td><td className="mono">{fmtCompact(w.oi)}</td><td className={clsx("mono", signClass(w.oiChange))}>{fmtCompact(w.oiChange)}</td></tr>)}</tbody>
          </table>
          <div className="text-muted text-[11px] mt-1">Max pain curve (total buyer payout if expiry settled at each strike):</div>
          <div className="h-[150px]">
            <ResponsiveContainer>
              <AreaChart data={a.mpNear} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid stroke="#1f2937" strokeDasharray="3 3" />
                <XAxis dataKey="strike" tick={{ fontSize: 10, fill: "#9ca3af" }} minTickGap={24} />
                <YAxis tick={{ fontSize: 10, fill: "#9ca3af" }} width={48} tickFormatter={(v) => fmtCompact(v, 0)} />
                <Tooltip contentStyle={tooltipStyle} formatter={(v) => fmtCompact(Number(v), 2)} labelFormatter={(l) => `Settle ${l}`} />
                <Area dataKey="pain" stroke="#f59e0b" fill="#f59e0b" fillOpacity={0.15} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      <div className="grid grid-cols-12 gap-3">
        <GexPanel chain={chain} strikes={a.near.map((r) => r.strike)} />
      </div>

      <ExpiryPanels symbol={chain.symbol} />

      <div className="grid grid-cols-12 gap-3">
        <Panel className="col-span-12 lg:col-span-6" title="Option buildup (strikes near ATM)">
          <table className="tbl">
            <thead><tr><th>Classification</th><th>Calls (strikes)</th><th>Call |ΔOI|</th><th>Puts (strikes)</th><th>Put |ΔOI|</th><th>Reads as</th></tr></thead>
            <tbody>
              {(["Long Buildup", "Short Buildup", "Short Covering", "Long Unwinding"] as Buildup[]).map((b) => (
                <tr key={b}>
                  <td><i className="inline-block w-2 h-2 rounded-full mr-2" style={{ background: BUILDUP_COLORS[b] }} />{b}</td>
                  <td className="mono">{a.dist.CE[b].count}</td><td className="mono">{fmtCompact(a.dist.CE[b].oi)}</td>
                  <td className="mono">{a.dist.PE[b].count}</td><td className="mono">{fmtCompact(a.dist.PE[b].oi)}</td>
                  <td className="text-muted text-[11px]">{READS[b]}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="text-[11px] text-muted">Call writing (call short buildup) is bearish/capping; put writing (put short buildup) is bullish/supportive.</div>
        </Panel>
        <Panel className="col-span-12 lg:col-span-6" title="Biggest OI changes today">
          <div className="grid grid-cols-2 gap-3">
            <LeaderTable title="Calls added" rows={a.leaders.ceAdded} tone="down" />
            <LeaderTable title="Puts added" rows={a.leaders.peAdded} tone="up" />
            <LeaderTable title="Calls unwound" rows={a.leaders.ceUnwound} />
            <LeaderTable title="Puts unwound" rows={a.leaders.peUnwound} />
          </div>
        </Panel>
      </div>

      <Panel title="Intraday OI trends" right={
        <div className="flex items-center gap-2">
          <span className="text-muted text-[11px]">{hist.length} snapshots this session</span>
          <Tabs value={side} onChange={setSide} options={[{ value: "both", label: "CE+PE" }, { value: "CE", label: "CE" }, { value: "PE", label: "PE" }]} />
        </div>
      }>
        {hist.length < 2 ? (
          <Empty>Trend lines build up while this app is open: a snapshot is stored roughly every minute (kept for 8 hours in your browser). Leave a tab open during market hours to record the session.</Empty>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
            <div className="lg:col-span-2">
              <div className="text-muted text-[11px] mb-1">Multi-strike OI ({side}) — click strikes below to choose</div>
              <SimpleLine data={multi} x="t" xFmt={timeFmt} series={strikesToTrack.map((k, i) => ({ key: `${k}`, name: `${k}`, color: COLORS[i % COLORS.length] }))} />
            </div>
            <div>
              <div className="text-muted text-[11px] mb-1">PCR vs spot</div>
              <SimpleLine data={multi} x="t" xFmt={timeFmt} yFmt={(v) => fmtNum(v, 2)} series={[{ key: "pcr", name: "PCR", color: "#38bdf8" }, { key: "spot", name: "Spot", color: "#e5e7eb", axis: "right" }]} />
            </div>
            <div className="lg:col-span-3">
              <div className="text-muted text-[11px] mb-1">Total call vs put OI</div>
              <SimpleLine data={multi} x="t" xFmt={timeFmt} height={180} series={[{ key: "ce", name: "Call OI", color: "#ef4444" }, { key: "pe", name: "Put OI", color: "#22c55e" }]} />
            </div>
          </div>
        )}
        <div className="flex flex-wrap gap-1 items-center">
          <span className="text-muted text-[11px] mr-1">Track strikes:</span>
          {a.near.map((r) => (
            <button key={r.strike} onClick={() => toggleWatch(r.strike)} className={clsx("chip border", watch.includes(r.strike) ? "border-accent text-accent" : "border-border text-muted", r.strike === a.atm && "font-bold")}>{r.strike}</button>
          ))}
        </div>
      </Panel>
    </div>
  );
}

const READS: Record<Buildup, string> = {
  "Long Buildup": "Fresh buying",
  "Short Buildup": "Fresh writing",
  "Short Covering": "Writers exiting",
  "Long Unwinding": "Buyers exiting",
  Neutral: "",
};

function LeaderTable({ title, rows, tone }: { title: string; rows: { strike: number; oiChange: number; oi: number }[]; tone?: "up" | "down" }) {
  return (
    <div>
      <div className={clsx("text-[11px] mb-1", tone === "up" ? "text-up" : tone === "down" ? "text-down" : "text-muted")}>{title}</div>
      <table className="tbl">
        <tbody>{rows.map((r) => <tr key={r.strike}><td className="mono">{r.strike}</td><td className={clsx("mono", signClass(r.oiChange))}>{fmtCompact(r.oiChange)}</td><td className="mono text-muted">{fmtCompact(r.oi)}</td></tr>)}</tbody>
      </table>
    </div>
  );
}

function interpretBias(pcrOI: number, peChg: number, ceChg: number, mp: number, spot: number): { label: string; why: string; tone: "up" | "down" | "muted" } {
  let score = 0;
  if (pcrOI > 1.2) score++; else if (pcrOI < 0.7) score--;
  if (peChg > ceChg * 1.3) score++; else if (ceChg > peChg * 1.3) score--;
  if (mp > spot * 1.003) score += 0.5; else if (mp < spot * 0.997) score -= 0.5;
  const why = `PCR ${pcrOI.toFixed(2)}, ${peChg > ceChg ? "puts" : "calls"} written more today`;
  if (score >= 1) return { label: "Bullish tilt", why, tone: "up" };
  if (score <= -1) return { label: "Bearish tilt", why, tone: "down" };
  return { label: "Range-bound", why, tone: "muted" };
}
