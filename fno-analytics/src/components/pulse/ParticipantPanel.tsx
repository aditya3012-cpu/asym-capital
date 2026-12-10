"use client";
import { useMemo } from "react";
import clsx from "clsx";
import { Bar, BarChart, CartesianGrid, Legend, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useParticipantOi } from "@/hooks/useData";
import { Panel, Skeleton, axisTick, gridStroke, tooltipStyle } from "@/components/ui";
import { SourceBadge } from "@/components/Shell";
import { participantViews } from "@/lib/analytics/participants";
import { fmtCompact, fmtNum, signClass } from "@/lib/format";

const fmtSigned = (v: number | null) => (v === null || !isFinite(v) ? "–" : `${v > 0 ? "+" : ""}${fmtCompact(v, 1)}`);

/** FII / DII / Pro / Client positioning in index futures and options (NSE Clearing, end of day). */
export function ParticipantPanel({ className }: { className?: string }) {
  const { data } = useParticipantOi();
  const views = useMemo(() => (data ? participantViews(data.today, data.prev) : []), [data]);
  const fii = views.find((v) => v.participant === "FII");

  return (
    <Panel className={className} title="Participant-wise OI (index derivatives)" subtitle={data ? `End of day ${data.today.date}${data.prev ? `, change vs ${data.prev.date}` : ""} · contracts` : "NSE Clearing, end of day"} right={data && <SourceBadge source={data.source} asOf={data.asOf} />}>
      {!data ? <Skeleton rows={5} /> : (
        <>
          {fii && (
            <div className="flex items-center gap-3 text-[12px]">
              <span className="text-muted">FII index futures long</span>
              <div className="flex-1 h-2.5 rounded-full overflow-hidden flex bg-panel2 border border-border" role="img" aria-label={`FII index futures ${fmtNum(fii.futIdxLongPct, 0)}% long`}>
                <div style={{ width: `${fii.futIdxLongPct}%`, background: "#22c55e" }} />
                <div style={{ width: `${100 - fii.futIdxLongPct}%`, background: "#ef4444" }} />
              </div>
              <span className={clsx("mono font-semibold", fii.futIdxLongPct >= 50 ? "text-up" : "text-down")}>{fmtNum(fii.futIdxLongPct, 1)}%</span>
            </div>
          )}
          <div className="overflow-auto">
            <table className="tbl text-[11.5px]">
              <thead>
                <tr><th>Participant</th><th>Idx fut net</th><th>Δ day</th><th>Long %</th><th>Idx call net</th><th>Idx put net</th><th title="Calls bought and puts written count as bullish; calls written and puts bought as bearish">Option stance</th><th>Δ day</th><th>Stock fut net</th></tr>
              </thead>
              <tbody>
                {views.map((v) => (
                  <tr key={v.participant}>
                    <td className="font-semibold">{v.participant}</td>
                    <td className={clsx("mono", signClass(v.futIdxNet))}>{fmtSigned(v.futIdxNet)}</td>
                    <td className={clsx("mono", signClass(v.futIdxNetChange ?? 0))}>{fmtSigned(v.futIdxNetChange)}</td>
                    <td className="mono">{isFinite(v.futIdxLongPct) ? `${fmtNum(v.futIdxLongPct, 0)}%` : "–"}</td>
                    <td className={clsx("mono", signClass(v.idxCallNet))}>{fmtSigned(v.idxCallNet)}</td>
                    <td className={clsx("mono", signClass(v.idxPutNet))}>{fmtSigned(v.idxPutNet)}</td>
                    <td className={clsx("mono font-semibold", signClass(v.idxOptionStance))}>{fmtSigned(v.idxOptionStance)}</td>
                    <td className={clsx("mono", signClass(v.idxOptionStanceChange ?? 0))}>{fmtSigned(v.idxOptionStanceChange)}</td>
                    <td className={clsx("mono", signClass(v.futStkNet))}>{fmtSigned(v.futStkNet)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="h-[180px]" role="img" aria-label="Net index futures and option stance by participant">
            <ResponsiveContainer>
              <BarChart data={views} margin={{ top: 6, right: 10, bottom: 0, left: 0 }}>
                <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="participant" tick={axisTick} />
                <YAxis tick={axisTick} width={52} tickFormatter={(v) => fmtCompact(v, 0)} />
                <Tooltip contentStyle={tooltipStyle} formatter={(v) => fmtSigned(Number(v))} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <ReferenceLine y={0} stroke="#6b7280" />
                <Bar dataKey="futIdxNet" name="Index futures net" fill="#38bdf8" isAnimationActive={false} />
                <Bar dataKey="idxOptionStance" name="Index option stance" fill="#a78bfa" isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="text-[11px] text-muted">
            Positions are gross open contracts per category; every long has a short elsewhere, so the four rows net to zero. Option stance is a sign, not a delta: it ignores strikes and moneyness.
          </div>
        </>
      )}
    </Panel>
  );
}
