"use client";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { ChainRow } from "@/lib/types";
import { fmtCompact, fmtNum } from "@/lib/format";
import { tooltipStyle } from "../ui";

export function OIBars({ rows, spot, field, maxPain, height = 260 }: { rows: ChainRow[]; spot: number; field: "oi" | "oiChange" | "volume"; maxPain?: number; height?: number }) {
  const data = rows.map((r) => ({ strike: r.strike, CE: r.CE?.[field] ?? 0, PE: r.PE?.[field] ?? 0 }));
  return (
    <div style={{ height }}>
      <ResponsiveContainer>
        <BarChart data={data} margin={{ top: 6, right: 10, bottom: 0, left: 0 }} barGap={0} barCategoryGap="20%">
          <CartesianGrid stroke="#1f2937" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="strike" tick={{ fontSize: 10, fill: "#9ca3af" }} interval="preserveStartEnd" minTickGap={24} />
          <YAxis tickFormatter={(v) => fmtCompact(v, 0)} tick={{ fontSize: 10, fill: "#9ca3af" }} width={48} />
          <Tooltip contentStyle={tooltipStyle} formatter={(v) => fmtCompact(Number(v), 2)} labelFormatter={(l) => `Strike ${l}`} />
          <Legend wrapperStyle={{ fontSize: 11 }} />
          <ReferenceLine y={0} stroke="#6b7280" />
          <ReferenceLine x={nearestStrike(rows, spot)} stroke="#e5e7eb" strokeDasharray="4 4" label={{ value: "Spot", fill: "#e5e7eb", fontSize: 10, position: "top" }} />
          {maxPain && <ReferenceLine x={maxPain} stroke="#f59e0b" strokeDasharray="2 2" label={{ value: "Max pain", fill: "#f59e0b", fontSize: 10, position: "insideTopRight" }} />}
          <Bar dataKey="CE" fill="#ef4444" fillOpacity={0.8} isAnimationActive={false} name={field === "oi" ? "Call OI" : field === "oiChange" ? "Call OI chg" : "Call volume"} />
          <Bar dataKey="PE" fill="#22c55e" fillOpacity={0.8} isAnimationActive={false} name={field === "oi" ? "Put OI" : field === "oiChange" ? "Put OI chg" : "Put volume"} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function nearestStrike(rows: ChainRow[], spot: number) {
  let b = rows[0]?.strike ?? spot;
  for (const r of rows) if (Math.abs(r.strike - spot) < Math.abs(b - spot)) b = r.strike;
  return b;
}

export function SmileChart({ points, spot, height = 240 }: { points: { strike: number; ce: number | null; pe: number | null }[]; spot: number; height?: number }) {
  return (
    <div style={{ height }}>
      <ResponsiveContainer>
        <LineChart data={points} margin={{ top: 6, right: 10, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="#1f2937" strokeDasharray="3 3" />
          <XAxis dataKey="strike" tick={{ fontSize: 10, fill: "#9ca3af" }} minTickGap={24} />
          <YAxis tick={{ fontSize: 10, fill: "#9ca3af" }} width={40} domain={["auto", "auto"]} tickFormatter={(v) => `${v}%`} />
          <Tooltip contentStyle={tooltipStyle} formatter={(v) => `${fmtNum(Number(v), 2)}%`} labelFormatter={(l) => `Strike ${l}`} />
          <Legend wrapperStyle={{ fontSize: 11 }} />
          <ReferenceLine x={spot} stroke="#e5e7eb" strokeDasharray="4 4" />
          <Line type="monotone" dataKey="ce" name="Call IV" stroke="#ef4444" dot={false} strokeWidth={2} connectNulls isAnimationActive={false} />
          <Line type="monotone" dataKey="pe" name="Put IV" stroke="#22c55e" dot={false} strokeWidth={2} connectNulls isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function SimpleLine({ data, x, series, height = 220, yFmt, xFmt }: { data: Record<string, unknown>[]; x: string; series: { key: string; name: string; color: string; axis?: "left" | "right" }[]; height?: number; yFmt?: (v: number) => string; xFmt?: (v: unknown) => string }) {
  const hasRight = series.some((s) => s.axis === "right");
  return (
    <div style={{ height }}>
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 6, right: hasRight ? 10 : 16, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="#1f2937" strokeDasharray="3 3" />
          <XAxis dataKey={x} tick={{ fontSize: 10, fill: "#9ca3af" }} tickFormatter={xFmt} minTickGap={30} />
          <YAxis yAxisId="left" tick={{ fontSize: 10, fill: "#9ca3af" }} width={52} tickFormatter={yFmt ?? ((v) => fmtCompact(v, 1))} domain={["auto", "auto"]} />
          {hasRight && <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 10, fill: "#9ca3af" }} width={44} domain={["auto", "auto"]} />}
          <Tooltip contentStyle={tooltipStyle} labelFormatter={xFmt} formatter={(v) => (yFmt ?? ((n: number) => fmtCompact(n, 2)))(Number(v))} />
          <Legend wrapperStyle={{ fontSize: 11 }} />
          {series.map((s) => (
            <Line key={s.key} yAxisId={s.axis ?? "left"} type="monotone" dataKey={s.key} name={s.name} stroke={s.color} dot={false} strokeWidth={2} isAnimationActive={false} connectNulls />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
