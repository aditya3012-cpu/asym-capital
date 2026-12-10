"use client";
import { fmtCompact, fmtNum, fmtPct } from "@/lib/format";

/** P&L grid: rows = days from now, columns = spot levels. Colour intensity scales with |P&L|. */
export function ScenarioHeatmap({ grid, spots, days, spot }: { grid: number[][]; spots: number[]; days: number[]; spot: number }) {
  const max = Math.max(1, ...grid.flat().map(Math.abs));
  const bg = (v: number) => {
    const a = Math.min(Math.abs(v) / max, 1) * 0.55 + 0.06;
    return v >= 0 ? `rgba(34,197,94,${a})` : `rgba(240,82,82,${a})`;
  };
  return (
    <div className="overflow-auto">
      <table className="tbl text-[11px]">
        <thead>
          <tr>
            <th className="!text-left">Day \ Spot</th>
            {spots.map((s) => (
              <th key={s} className={Math.abs(s - spot) < spot * 0.001 ? "!text-accent" : undefined}>
                <div className="mono">{fmtNum(s, 0)}</div>
                <div className="text-[9.5px] text-muted/80">{fmtPct(((s - spot) / spot) * 100, 1)}</div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {grid.map((row, i) => (
            <tr key={days[i]}>
              <td className="mono text-muted">{days[i] === 0 ? "Today" : `T+${fmtNum(days[i], days[i] % 1 ? 1 : 0)}d`}</td>
              {row.map((v, j) => (
                <td key={j} className="mono !text-center" style={{ background: bg(v) }} title={`₹${fmtNum(v, 0)}`}>{fmtCompact(v, 1)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="text-[11px] text-muted mt-1">Each cell reprices every leg at that spot and date with the current IV shift. Last row is the nearest expiry.</div>
    </div>
  );
}
