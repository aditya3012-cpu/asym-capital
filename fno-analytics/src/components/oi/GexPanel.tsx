"use client";
import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Metric, Panel, axisTick, gridStroke, tooltipStyle } from "@/components/ui";
import { deltaAdjustedOi, gexProfile } from "@/lib/analytics/gex";
import { fmtCompact, fmtNum, fmtPct } from "@/lib/format";
import type { Chain } from "@/lib/types";

export function GexPanel({ chain, strikes }: { chain: Chain; strikes: number[] }) {
  const g = useMemo(() => gexProfile(chain, new Date(chain.asOf)), [chain]);
  const dOi = useMemo(() => deltaAdjustedOi(chain), [chain]);
  const keep = new Set(strikes);
  const data = g.byStrike.filter((x) => keep.has(x.strike));
  const positive = g.total >= 0;
  return (
    <Panel title="Dealer gamma exposure (GEX)" subtitle="₹ of hedge flow per 1% move, assuming dealers are long calls and short puts against customers" className="col-span-12">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <Metric label="Net GEX" value={`${g.total < 0 ? "−" : ""}₹${fmtCompact(Math.abs(g.total), 2)}`} sub="per 1% move" tone={positive ? "up" : "down"} />
        <Metric label="Regime" value={positive ? "Positive gamma" : "Negative gamma"} sub={positive ? "hedging dampens moves" : "hedging amplifies moves"} tone={positive ? "up" : "down"} />
        <Metric label="Gamma flip" value={g.flip === null ? "none within ±8%" : fmtNum(g.flip, 0)} sub={g.flip === null ? undefined : `${fmtPct(((g.flip - chain.spot) / chain.spot) * 100, 2)} vs spot`} tone="accent" hint="Spot level at which total dealer gamma changes sign, re-evaluating every strike's gamma at that level." />
        <Metric label="Delta-adjusted OI" value={fmtCompact(dOi.net, 2)} sub={`calls ${fmtCompact(dOi.calls, 1)} · puts ${fmtCompact(dOi.puts, 1)} (units)`} hint="Σ delta × OI × lot. SEBI measures F&O position limits on a delta-adjusted basis." />
      </div>
      <div className="h-[220px]" role="img" aria-label="Net gamma exposure by strike">
        <ResponsiveContainer>
          <BarChart data={data} margin={{ top: 6, right: 10, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="strike" tick={axisTick} minTickGap={24} />
            <YAxis tick={axisTick} width={56} tickFormatter={(v) => fmtCompact(v, 0)} />
            <Tooltip contentStyle={tooltipStyle} formatter={(v) => `${Number(v) < 0 ? "−" : ""}₹${fmtCompact(Math.abs(Number(v)), 2)}`} labelFormatter={(l) => `Strike ${l}`} />
            <ReferenceLine y={0} stroke="#64748b" />
            <ReferenceLine x={nearest(data.map((d) => d.strike), chain.spot)} stroke="#e6eaf0" strokeDasharray="4 4" label={{ value: "Spot", fill: "#e6eaf0", fontSize: 10, position: "top" }} />
            {g.flip !== null && <ReferenceLine x={nearest(data.map((d) => d.strike), g.flip)} stroke="#a78bfa" strokeDasharray="2 2" label={{ value: "Flip", fill: "#a78bfa", fontSize: 10, position: "insideTopRight" }} />}
            <Bar dataKey="net" name="Net GEX" isAnimationActive={false}>
              {data.map((d) => <Cell key={d.strike} fill={d.net >= 0 ? "#22c55e" : "#f05252"} fillOpacity={0.8} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="text-[11px] text-muted">A positioning heuristic: the real split of dealer and customer books is not published, so read GEX as where hedging flows are likely to concentrate, not as a forecast.</div>
    </Panel>
  );
}

function nearest(ks: number[], x: number) {
  return ks.reduce((b, k) => (Math.abs(k - x) < Math.abs(b - x) ? k : b), ks[0] ?? x);
}
