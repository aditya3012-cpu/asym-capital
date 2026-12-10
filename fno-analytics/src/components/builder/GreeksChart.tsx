"use client";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmtNum } from "@/lib/format";
import { tooltipStyle } from "../ui";

export function GreeksChart({ data, spot, keyName, color }: { data: { spot: number; delta: number; gamma: number; theta: number; vega: number }[]; spot: number; keyName: "delta" | "gamma" | "theta" | "vega"; color: string }) {
  return (
    <div className="h-[160px]">
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 6, right: 10, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="#1f2937" strokeDasharray="3 3" />
          <XAxis dataKey="spot" type="number" domain={["dataMin", "dataMax"]} tickFormatter={(v) => fmtNum(v, 0)} tick={{ fontSize: 10, fill: "#9ca3af" }} tickCount={6} />
          <YAxis tick={{ fontSize: 10, fill: "#9ca3af" }} width={48} tickFormatter={(v) => fmtNum(v, keyName === "gamma" ? 3 : 0)} />
          <Tooltip contentStyle={tooltipStyle} labelFormatter={(v) => `Spot ${fmtNum(Number(v), 0)}`} formatter={(v) => fmtNum(Number(v), keyName === "gamma" ? 4 : 2)} />
          <ReferenceLine x={spot} stroke="#e5e7eb" strokeDasharray="4 4" />
          <ReferenceLine y={0} stroke="#6b7280" />
          <Line type="monotone" dataKey={keyName} stroke={color} strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
