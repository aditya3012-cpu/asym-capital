"use client";
import { Area, CartesianGrid, ComposedChart, Line, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { PayoffPoint } from "@/lib/strategy/types";
import { fmtCompact, fmtINR, fmtNum } from "@/lib/format";
import { tooltipStyle } from "../ui";

export function PayoffChart({ data, spot, breakevens, targetPrice, sd1, onPickTarget }: { data: PayoffPoint[]; spot: number; breakevens: number[]; targetPrice?: number; sd1?: number; onPickTarget?: (p: number) => void }) {
  const rows = data.map((p) => ({ ...p, pos: p.expiry >= 0 ? p.expiry : 0, neg: p.expiry < 0 ? p.expiry : 0 }));
  return (
    <div className="h-[340px] w-full">
      <ResponsiveContainer>
        <ComposedChart data={rows} margin={{ top: 8, right: 16, bottom: 4, left: 8 }} onClick={(e) => { const v = (e as { activeLabel?: unknown })?.activeLabel; if (onPickTarget && typeof v === "number") onPickTarget(v); }}>
          <CartesianGrid stroke="#1f2937" strokeDasharray="3 3" />
          <XAxis dataKey="spot" type="number" domain={["dataMin", "dataMax"]} tickFormatter={(v) => fmtNum(v, 0)} tick={{ fontSize: 11, fill: "#9ca3af" }} tickCount={9} />
          <YAxis tickFormatter={(v) => fmtCompact(v, 1)} tick={{ fontSize: 11, fill: "#9ca3af" }} width={56} />
          <Tooltip
            contentStyle={tooltipStyle}
            labelFormatter={(v) => `Spot ${fmtNum(Number(v), 0)}`}
            formatter={(v, name) => [fmtINR(Number(v)), name === "expiry" ? "At expiry" : name === "target" ? "On target date" : name]}
          />
          {sd1 && <ReferenceArea x1={spot - sd1} x2={spot + sd1} fill="#38bdf8" fillOpacity={0.05} />}
          {sd1 && <ReferenceArea x1={spot - 2 * sd1} x2={spot + 2 * sd1} fill="#38bdf8" fillOpacity={0.03} />}
          <Area type="monotone" dataKey="pos" stroke="none" fill="#22c55e" fillOpacity={0.18} isAnimationActive={false} legendType="none" tooltipType="none" />
          <Area type="monotone" dataKey="neg" stroke="none" fill="#ef4444" fillOpacity={0.18} isAnimationActive={false} legendType="none" tooltipType="none" />
          <ReferenceLine y={0} stroke="#6b7280" />
          <ReferenceLine x={spot} stroke="#e5e7eb" strokeDasharray="4 4" label={{ value: "Spot", fill: "#e5e7eb", fontSize: 10, position: "top" }} />
          {targetPrice && <ReferenceLine x={targetPrice} stroke="#f59e0b" strokeDasharray="2 2" label={{ value: "Target", fill: "#f59e0b", fontSize: 10, position: "top" }} />}
          {breakevens.map((b) => (
            <ReferenceLine key={b} x={b} stroke="#a78bfa" strokeDasharray="2 2" label={{ value: `BE ${fmtNum(b, 0)}`, fill: "#a78bfa", fontSize: 10, position: "insideBottom" }} />
          ))}
          <Line type="monotone" dataKey="expiry" stroke="#e5e7eb" strokeWidth={2} dot={false} isAnimationActive={false} />
          <Line type="monotone" dataKey="target" stroke="#38bdf8" strokeWidth={2} dot={false} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
