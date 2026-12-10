"use client";
import clsx from "clsx";
import { useOiExpiries } from "@/hooks/useData";
import { useStore } from "@/store/useStore";
import { Panel, Skeleton } from "@/components/ui";
import { SourceBadge } from "@/components/Shell";
import { BUILDUP_COLORS, fmtCompact, fmtNum, signClass } from "@/lib/format";
import type { BuildupCell } from "@/lib/analytics/expiries";

/** Per-expiry positioning table and a strike × expiry buildup heat grid. */
export function ExpiryPanels({ symbol }: { symbol: string }) {
  const { data } = useOiExpiries(symbol);
  const setExpiry = useStore((s) => s.setExpiry);
  const d = data && data.symbol === symbol ? data : undefined;

  return (
    <div className="grid grid-cols-12 gap-3">
      <Panel className="col-span-12 xl:col-span-6" title="Positioning by expiry" subtitle="PCR, max pain and OI walls for every listed expiry; click a row to switch the terminal to it" right={d && <SourceBadge source={d.source} asOf={d.asOf} />}>
        {!d ? <Skeleton rows={5} /> : (
          <div className="overflow-auto">
            <table className="tbl text-[11.5px]">
              <thead><tr><th>Expiry</th><th>Days</th><th>PCR</th><th>Max pain</th><th>Put wall</th><th>Call wall</th><th>ATM IV</th><th>CE OI chg</th><th>PE OI chg</th><th>OI share</th></tr></thead>
              <tbody>
                {d.summaries.map((s) => (
                  <tr key={s.expiry} className="cursor-pointer hover:bg-panel2" onClick={() => setExpiry(s.expiry)} title={`Switch to ${s.expiry}`}>
                    <td className="whitespace-nowrap">{s.expiry}</td>
                    <td className="mono">{fmtNum(s.days, 1)}</td>
                    <td className={clsx("mono", s.pcrOi > 1.2 ? "text-up" : s.pcrOi < 0.7 ? "text-down" : undefined)}>{fmtNum(s.pcrOi)}</td>
                    <td className="mono text-accent">{fmtNum(s.maxPain, 0)}</td>
                    <td className="mono text-up">{s.putWall ?? "–"}</td>
                    <td className="mono text-down">{s.callWall ?? "–"}</td>
                    <td className="mono">{isFinite(s.atmIv) ? `${fmtNum(s.atmIv, 1)}%` : "–"}</td>
                    <td className={clsx("mono", signClass(s.ceOIChange))}>{fmtCompact(s.ceOIChange)}</td>
                    <td className={clsx("mono", signClass(s.peOIChange))}>{fmtCompact(s.peOIChange)}</td>
                    <td className="mono">
                      <div className="flex items-center gap-1.5">
                        <div className="h-1.5 w-12 bg-panel2 rounded-full overflow-hidden"><div className="h-full bg-accent" style={{ width: `${Math.min(100, s.oiShare || 0)}%` }} /></div>
                        {fmtNum(s.oiShare, 0)}%
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel className="col-span-12 xl:col-span-6" title="Buildup heat map (strike × expiry)" subtitle="Tint: green where put OI was added faster than call OI (support), red where calls were written. Dots: call | put buildup.">
        {!d ? <Skeleton rows={8} /> : (
          <div className="overflow-auto max-h-[420px]">
            <table className="tbl text-[11px]">
              <thead><tr><th>Strike</th>{d.matrix.expiries.map((e) => <th key={e} className="!text-center whitespace-nowrap">{e.slice(0, 6)}</th>)}</tr></thead>
              <tbody>
                {d.matrix.strikes.map((k, i) => {
                  const atm = Math.abs(k - d.spot) === Math.min(...d.matrix.strikes.map((x) => Math.abs(x - d.spot)));
                  return (
                    <tr key={k}>
                      <td className={clsx("mono font-semibold", atm && "text-accent")}>{k}</td>
                      {d.matrix.cells[i].map((c, j) => <HeatCell key={j} cell={c} scale={d.matrix.scale} />)}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

function HeatCell({ cell, scale }: { cell: BuildupCell | null; scale: number }) {
  if (!cell) return <td className="!text-center text-muted">·</td>;
  const net = cell.peOIChange - cell.ceOIChange;
  const t = Math.min(1, Math.abs(net) / scale);
  const bg = net >= 0 ? `rgba(34,197,94,${0.08 + 0.42 * t})` : `rgba(239,68,68,${0.08 + 0.42 * t})`;
  const dot = (b?: string) => <i className="inline-block w-1.5 h-1.5 rounded-full" style={{ background: b ? BUILDUP_COLORS[b] : "transparent" }} />;
  return (
    <td className="!text-center mono" style={{ background: bg }} title={`Call: ${cell.ce ?? "–"} (${fmtCompact(cell.ceOIChange)})\nPut: ${cell.pe ?? "–"} (${fmtCompact(cell.peOIChange)})`}>
      <span className="inline-flex items-center gap-1">{dot(cell.ce)}<span className="text-[10.5px]">{fmtCompact(net)}</span>{dot(cell.pe)}</span>
    </td>
  );
}
