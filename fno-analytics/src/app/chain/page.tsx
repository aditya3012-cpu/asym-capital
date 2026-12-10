"use client";
import { Fragment, useMemo, useState } from "react";
import clsx from "clsx";
import { useRouter } from "next/navigation";
import { useChain } from "@/hooks/useData";
import { useStore } from "@/store/useStore";
import { ErrorNote, Metric, PageLoading, Panel, Tabs } from "@/components/ui";
import { OIBars, SmileChart, SimpleLine } from "@/components/chain/charts";
import { atmStrike, maxPain, oiWalls, pcr } from "@/lib/analytics/oi";
import { atmIV, atmStraddle, expectedMove, ivSmile, refPrice, skewMetrics, straddleCurve } from "@/lib/analytics/vol";
import { BUILDUP_COLORS, fmtCompact, fmtNum, fmtPct, signClass } from "@/lib/format";
import { daysToExpiry } from "@/lib/pricing/black76";
import { newLegId } from "@/lib/strategy/templates";
import type { OptionQuote } from "@/lib/types";

type Cols = "basic" | "greeks" | "full";

/** Cells per side: 6 basic, +4 Greeks, +4 for bid/ask and intrinsic/time value. */
const colCount = (c: Cols) => (c === "basic" ? 6 : c === "greeks" ? 10 : 14);

export default function ChainPage() {
  const { data: chain, error } = useChain();
  const addLeg = useStore((s) => s.addLeg);
  const toggleWatch = useStore((s) => s.toggleWatchStrike);
  const watch = useStore((s) => s.watchStrikes);
  const router = useRouter();
  const [cols, setCols] = useState<Cols>("basic");
  const [range, setRange] = useState(12);
  const [chart, setChart] = useState<"oi" | "oiChange" | "volume" | "smile" | "straddle">("oi");

  const a = useMemo(() => {
    if (!chain) return undefined;
    const ref = refPrice(chain);
    const atm = atmStrike(chain.rows, ref);
    const idx = chain.rows.findIndex((r) => r.strike === atm);
    const rows = chain.rows.slice(Math.max(0, idx - range), idx + range + 1);
    const mp = maxPain(chain.rows, chain.lotSize);
    return { atm, ref, rows, mp, pcr: pcr(chain), walls: oiWalls(chain.rows, chain.spot), iv: atmIV(chain), smile: ivSmile(chain.rows, ref), straddle: straddleCurve(rows), sk: skewMetrics(chain), st: atmStraddle(chain), dte: daysToExpiry(chain.expiry, new Date(chain.asOf)) };
  }, [chain, range]);

  if (error && !chain) return <ErrorNote detail={error} />;
  if (!chain || !a) return <PageLoading label="Loading option chain…" />;

  const add = (q: OptionQuote, side: "BUY" | "SELL") => {
    addLeg({ id: newLegId(), instrument: q.type, side, strike: q.strike, expiry: q.expiry, lots: 1, price: q.ltp, iv: q.ivCalc ?? q.iv });
  };
  const em = expectedMove(chain.spot, a.iv, a.dte);
  const maxOI = Math.max(...chain.rows.map((r) => Math.max(r.CE?.oi ?? 0, r.PE?.oi ?? 0)), 1);

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
        <Metric label="Spot / Forward" value={fmtNum(chain.spot)} sub={`Fwd ${fmtNum(a.ref)} (${chain.forwardSource === "futures" ? "futures" : chain.forwardSource === "parity" ? "put-call parity" : "model"})`} hint="Forward for this expiry: the same-expiry futures price when one is listed, otherwise implied from put-call parity. IVs and Greeks are computed on it." />
        <Metric label="PCR (OI)" value={fmtNum(a.pcr.oi)} sub={`Vol PCR ${fmtNum(a.pcr.vol)}`} tone={a.pcr.oi > 1.2 ? "up" : a.pcr.oi < 0.7 ? "down" : undefined} />
        <Metric label="Max pain" value={fmtNum(a.mp.strike, 0)} sub={`${fmtPct(((a.mp.strike - chain.spot) / chain.spot) * 100)} from spot`} tone="accent" />
        <Metric label="ATM IV" value={`${fmtNum(a.iv, 1)}%`} sub={`25Δ RR ${a.sk.skew25 === null ? "–" : (a.sk.skew25 > 0 ? "+" : "") + a.sk.skew25.toFixed(1)} · fly ${a.sk.fly25 === null ? "–" : a.sk.fly25.toFixed(1)} pts`} hint="25Δ risk reversal = IV(25Δ put) − IV(25Δ call): positive means puts are richer. Fly = average wing IV − ATM IV." />
        <Metric label="Expected move" value={`±${fmtNum(em, 0)}`} sub={a.st ? `straddle ${fmtNum(a.st.price, 0)} · 1σ ${fmtNum(chain.spot - em, 0)}–${fmtNum(chain.spot + em, 0)}` : `1σ by expiry · ${fmtNum(chain.spot - em, 0)}–${fmtNum(chain.spot + em, 0)}`} hint="1σ move to expiry from ATM IV. The ATM straddle price approximates the expected absolute move (≈ 0.8σ)." />
        <Metric label="Resistance (CE OI)" value={a.walls.resistance.map((w) => w.strike).join(" · ") || "–"} sub={a.walls.resistance[0] ? `${fmtCompact(a.walls.resistance[0].oi)} OI` : undefined} tone="down" />
        <Metric label="Support (PE OI)" value={a.walls.support.map((w) => w.strike).join(" · ") || "–"} sub={a.walls.support[0] ? `${fmtCompact(a.walls.support[0].oi)} OI` : undefined} tone="up" />
        <Metric label="Total OI chg" value={<span><span className="text-down">CE {fmtCompact(chain.totals.ceOIChange)}</span> <span className="text-up ml-1">PE {fmtCompact(chain.totals.peOIChange)}</span></span>} sub={`${a.dte.toFixed(1)} days to expiry`} />
      </div>

      <Panel title={`Option chain · ${chain.symbol} · ${chain.expiry}`} right={
        <div className="flex items-center gap-2">
          <label className="text-muted text-[11px]">Strikes ± <input type="number" className="input w-14 mono" min={3} max={40} value={range} onChange={(e) => setRange(Math.max(3, Number(e.target.value) || 12))} /></label>
          <Tabs value={cols} onChange={setCols} options={[{ value: "basic", label: "Basic" }, { value: "greeks", label: "Greeks" }, { value: "full", label: "Full" }]} />
          <button className="btn" onClick={() => router.push("/builder")}>Open builder →</button>
        </div>
      }>
        <div className="overflow-auto max-h-[62vh]">
          <table className="tbl text-[11.5px]">
            <thead>
              <tr>
                <th className="!text-center" colSpan={colCount(cols)}>CALLS</th>
                <th className="!text-center">Strike</th>
                <th className="!text-center" colSpan={colCount(cols)}>PUTS</th>
              </tr>
              <tr>
                {headCells(cols, "CE")}
                <th className="!text-center">★</th>
                {headCells(cols, "PE")}
              </tr>
            </thead>
            <tbody>
              {a.rows.map((r, i) => {
                const isAtm = r.strike === a.atm;
                const prev = a.rows[i - 1];
                const spotHere = prev && prev.strike < chain.spot && r.strike >= chain.spot;
                return (
                  <Fragment key={r.strike}>
                  {spotHere && (
                    <tr aria-label={`Spot ${fmtNum(chain.spot)}`}>
                      <td colSpan={colCount(cols) * 2 + 1} className="!p-0">
                        <div className="relative h-[14px] flex items-center justify-center">
                          <div className="absolute inset-x-0 top-1/2 border-t border-dashed border-accent/60" />
                          <span className="relative px-2 text-[10px] mono text-accent bg-panel">Spot {fmtNum(chain.spot)}</span>
                        </div>
                      </td>
                    </tr>
                  )}
                  <tr className={clsx(isAtm && "bg-panel2", watch.includes(r.strike) && "outline outline-1 outline-accent/40")}>
                    {cells(r.CE, cols, r.strike < chain.spot, maxOI, add, "CE", chain.spot)}
                    <td className="!text-center mono font-semibold cursor-pointer select-none" onClick={() => toggleWatch(r.strike)} title="Toggle in multi-strike OI">
                      <span className={clsx(isAtm && "text-accent")}>{r.strike}</span>
                      {r.CE?.buildup && r.PE?.buildup && <div className="text-[9px] text-muted">{isAtm ? "ATM" : ""}</div>}
                    </td>
                    {cells(r.PE, cols, r.strike > chain.spot, maxOI, add, "PE", chain.spot)}
                  </tr>
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="text-[11px] text-muted flex flex-wrap gap-3">
          <span>Click a price: <b>B</b> buy / <b>S</b> sell adds the leg to the builder.</span>
          <span>Click a strike to track it in Multi-strike OI (OI Analytics tab).</span>
          <span>Buildup from LTP change × OI change:</span>
          {Object.entries(BUILDUP_COLORS).map(([k, c]) => <span key={k} className="flex items-center gap-1"><i className="inline-block w-2 h-2 rounded-full" style={{ background: c }} />{k}</span>)}
        </div>
      </Panel>

      <Panel title="Charts" right={<Tabs value={chart} onChange={setChart} options={[{ value: "oi", label: "OI" }, { value: "oiChange", label: "OI change" }, { value: "volume", label: "Volume" }, { value: "smile", label: "IV smile" }, { value: "straddle", label: "Straddle" }]} />}>
        {chart === "smile" ? <SmileChart points={a.smile.filter((p) => Math.abs(p.strike - a.ref) < a.ref * 0.08)} spot={a.ref} /> :
          chart === "straddle" ? <SimpleLine data={a.straddle} x="strike" series={[{ key: "straddle", name: "Straddle (CE+PE)", color: "#38bdf8" }, { key: "ce", name: "Call", color: "#ef4444" }, { key: "pe", name: "Put", color: "#22c55e" }]} yFmt={(v) => fmtNum(v, 0)} /> :
            <OIBars rows={a.rows} spot={chain.spot} field={chart} maxPain={a.mp.strike} />}
      </Panel>
    </div>
  );
}

function headCells(cols: Cols, side: "CE" | "PE") {
  const basic = ["OI", "OI chg", "Vol", "IV", "LTP", "Chg%"];
  const greeks = ["Δ", "Γ", "Θ", "V"];
  const full = ["Bid", "Ask", "Intr", "Time"];
  let list = side === "CE" ? [...basic] : [...basic].reverse();
  if (cols !== "basic") list = side === "CE" ? [...greeks, ...list] : [...list, ...greeks.slice().reverse()];
  if (cols === "full") list = side === "CE" ? [...full, ...list] : [...list, ...full.slice().reverse()];
  return list.map((h, i) => <th key={side + h + i} className={side === "CE" ? "!text-right" : "!text-left"}>{h}</th>);
}

function cells(q: OptionQuote | undefined, cols: Cols, itm: boolean, maxOI: number, add: (q: OptionQuote, side: "BUY" | "SELL") => void, side: "CE" | "PE", spot: number) {
  if (!q) return Array.from({ length: colCount(cols) }, (_, i) => <td key={i} />);
  const intrinsic = Math.max(side === "CE" ? spot - q.strike : q.strike - spot, 0);
  const timeValue = q.ltp - intrinsic;
  const bg = itm ? "bg-[#1a2234]" : "";
  const align = side === "CE" ? "text-right" : "!text-left";
  const oiBar = (v: number, color: string) => (
    <div className="relative">
      <div className="absolute inset-y-0 right-0 opacity-20 rounded-sm" style={{ width: `${Math.min(100, (v / maxOI) * 100)}%`, background: color }} />
      <span className="relative mono">{fmtCompact(v, 1)}</span>
    </div>
  );
  const dot = q.buildup ? <i className="inline-block w-1.5 h-1.5 rounded-full mr-1 align-middle" style={{ background: BUILDUP_COLORS[q.buildup] }} title={q.buildup} /> : null;
  const items: React.ReactNode[] = [
    <td key="oi" className={clsx(bg, align)}>{oiBar(q.oi, side === "CE" ? "#ef4444" : "#22c55e")}</td>,
    <td key="oic" className={clsx(bg, align, "mono", signClass(q.oiChange))}>{dot}{fmtCompact(q.oiChange, 1)}</td>,
    <td key="vol" className={clsx(bg, align, "mono text-muted")}>{fmtCompact(q.volume, 1)}</td>,
    <td key="iv" className={clsx(bg, align, "mono")}>{fmtNum(q.ivCalc ?? q.iv, 1)}</td>,
    <td key="ltp" className={clsx(bg, align, "mono font-semibold")}>
      <span className="inline-flex items-center gap-1">
        <button className="chip bg-up/20 text-up hover:bg-up/40" onClick={() => add(q, "BUY")}>B</button>
        <span>{fmtNum(q.ltp)}</span>
        <button className="chip bg-down/20 text-down hover:bg-down/40" onClick={() => add(q, "SELL")}>S</button>
      </span>
    </td>,
    <td key="chg" className={clsx(bg, align, "mono", signClass(q.pctChange))}>{fmtPct(q.pctChange, 1)}</td>,
  ];
  const greeks = [
    <td key="d" className={clsx(bg, align, "mono")}>{fmtNum(q.delta, 2)}</td>,
    <td key="g" className={clsx(bg, align, "mono")}>{q.gamma !== undefined ? q.gamma.toFixed(4) : "–"}</td>,
    <td key="t" className={clsx(bg, align, "mono")}>{fmtNum(q.theta, 1)}</td>,
    <td key="v" className={clsx(bg, align, "mono")}>{fmtNum(q.vega, 1)}</td>,
  ];
  const full = [
    <td key="b" className={clsx(bg, align, "mono text-muted")}>{fmtNum(q.bid)}</td>,
    <td key="a" className={clsx(bg, align, "mono text-muted")}>{fmtNum(q.ask)}</td>,
    <td key="in" className={clsx(bg, align, "mono")} title="Intrinsic value against spot">{fmtNum(intrinsic)}</td>,
    <td key="tv" className={clsx(bg, align, "mono", timeValue < 0 && "text-warn")} title={timeValue < 0 ? "Trades below intrinsic: stale print or deep ITM European discount" : "Time value = LTP − intrinsic"}>{fmtNum(timeValue)}</td>,
  ];
  let list = side === "CE" ? items : items.slice().reverse();
  if (cols !== "basic") list = side === "CE" ? [...greeks, ...list] : [...list, ...greeks.slice().reverse()];
  if (cols === "full") list = side === "CE" ? [...full, ...list] : [...list, ...full.slice().reverse()];
  return list;
}
