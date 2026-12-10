"use client";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmtCompact, fmtNum } from "@/lib/format";
import type { PositionGreeks } from "@/lib/strategy/types";
import { axisTick, gridStroke, tooltipStyle } from "../ui";

export function GreeksChart({ data, spot, keyName, color }: { data: ({ spot: number } & PositionGreeks)[]; spot: number; keyName: keyof PositionGreeks; color: string }) {
  const small = keyName === "gamma";
  return (
    <div className="h-[160px]">
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 6, right: 10, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" />
          <XAxis dataKey="spot" type="number" domain={["dataMin", "dataMax"]} tickFormatter={(v) => fmtNum(v, 0)} tick={axisTick} tickCount={6} />
          <YAxis tick={axisTick} width={52} tickFormatter={(v) => (small ? fmtNum(v, 3) : fmtCompact(v, 1))} />
          <Tooltip contentStyle={tooltipStyle} labelFormatter={(v) => `Spot ${fmtNum(Number(v), 0)}`} formatter={(v) => fmtNum(Number(v), small ? 4 : 2)} />
          <ReferenceLine x={spot} stroke="#e6eaf0" strokeDasharray="4 4" />
          <ReferenceLine y={0} stroke="#64748b" />
          <Line type="monotone" dataKey={keyName} stroke={color} strokeWidth={2} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
