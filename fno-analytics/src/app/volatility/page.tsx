"use client";
import { useMemo } from "react";
import clsx from "clsx";
import { CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis, Bar, Legend } from "recharts";
import { useChain, useHistory, useTerm } from "@/hooks/useData";
import { useStore } from "@/store/useStore";
import { ErrorNote, Metric, PageLoading, Panel, axisTick, gridStroke, tooltipStyle } from "@/components/ui";
import { SourceBadge } from "@/components/Shell";
import { SmileChart, SimpleLine } from "@/components/chain/charts";
import { forwardVols, realisedVol, SURFACE_BUCKETS } from "@/lib/analytics/term";
import { ivSmile, refPrice, skewMetrics, atmIV } from "@/lib/analytics/vol";
import { fmtNum } from "@/lib/format";

export default function VolatilityPage() {
  const symbol = useStore((s) => s.symbol);
  const { data: term, error: termErr, refresh } = useTerm(symbol);
  const { data: hist } = useHistory(symbol);
  const { data: chain } = useChain();

  const termOk = term && term.symbol === symbol ? term : undefined;
  const histOk = hist && hist.symbol === symbol ? hist : undefined;

  const rolling = useMemo(() => {
    if (!histOk) return [];
    const d = histOk.daily;
    return d.map((p, i) => ({
      date: p.date,
      iv: p.atmIv,
      rv20: i >= 20 ? Math.round(realisedVol(d.slice(i - 20, i + 1).map((x) => x.spot)) * 100) / 100 : null,
      spot: p.spot,
    }));
  }, [histOk]);

  const fwd = useMemo(() => (termOk ? forwardVols(termOk.points) : []), [termOk]);
  const smile = useMemo(() => (chain ? ivSmile(chain.rows, refPrice(chain)).filter((p) => Math.abs(p.strike - refPrice(chain)) < refPrice(chain) * 0.08) : []), [chain]);

  if (termErr && !termOk) return <ErrorNote detail={termErr} onRetry={refresh} />;
  if (!termOk) return <PageLoading label="Building the volatility term structure…" />;

  const pts = termOk.points;
  const near = pts[0];
  const far = pts[pts.length - 1];
  const sk = chain ? skewMetrics(chain) : undefined;
  const chainIv = chain ? atmIV(chain) : NaN;
  const stats = histOk?.ivStats;
  const rv20 = histOk?.realised.rv20 ?? NaN;
  const premium = termOk.iv30 - rv20;
  const allSurface = pts.flatMap((p) => SURFACE_BUCKETS.map((b) => p.surface[String(b)])).filter((v): v is number => v !== null);
  const lo = Math.min(...allSurface), hi = Math.max(...allSurface);
  const heat = (v: number | null) => {
    if (v === null || !isFinite(lo) || hi <= lo) return undefined;
    const t = (v - lo) / (hi - lo);
    return `rgba(${Math.round(56 + 189 * t)}, ${Math.round(189 - 100 * t)}, ${Math.round(248 - 160 * t)}, 0.28)`;
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2">
        <Metric label="30-day IV" value={`${fmtNum(termOk.iv30, 2)}%`} sub="constant maturity" tone="accent" hint="ATM IV interpolated in total variance to a fixed 30 calendar days, so it is comparable day to day." />
        <Metric label="IV rank (1y)" value={stats && isFinite(stats.rank) ? fmtNum(stats.rank, 0) : "–"} sub={stats && isFinite(stats.low) ? `range ${fmtNum(stats.low, 1)}–${fmtNum(stats.high, 1)}%` : "needs history"} tone={stats && stats.rank > 70 ? "warn" : undefined} hint="Where today's 30-day IV sits between its 1-year low (0) and high (100)." />
        <Metric label="IV percentile" value={stats && isFinite(stats.percentile) ? `${fmtNum(stats.percentile, 0)}%` : "–"} sub={stats ? `${stats.n} sessions` : undefined} hint="Share of the past year's sessions with a lower 30-day IV." />
        <Metric label="Realised vol 20d" value={isFinite(rv20) ? `${fmtNum(rv20, 2)}%` : "–"} sub={histOk ? `10d ${fmtNum(histOk.realised.rv10, 1)} · 60d ${fmtNum(histOk.realised.rv60, 1)}` : undefined} />
        <Metric label="IV − RV (20d)" value={isFinite(premium) ? `${premium > 0 ? "+" : ""}${fmtNum(premium, 2)} pts` : "–"} sub={isFinite(premium) ? (premium > 0 ? "options rich vs realised" : "options cheap vs realised") : undefined} tone={isFinite(premium) ? (premium > 0 ? "up" : "down") : undefined} />
        <Metric label="Term slope" value={near && far && far !== near ? `${far.atmIv - near.atmIv > 0 ? "+" : ""}${fmtNum(far.atmIv - near.atmIv, 2)} pts` : "–"} sub={near && far ? `${near.expiry} → ${far.expiry}` : undefined} tone={near && far && far.atmIv < near.atmIv ? "warn" : undefined} hint="Far minus near ATM IV. Negative (backwardation) usually means near-term event risk or stress." />
        <Metric label="25Δ risk reversal" value={sk?.skew25 != null ? `${sk.skew25 > 0 ? "+" : ""}${fmtNum(sk.skew25, 2)} pts` : "–"} sub={chain ? `${chain.expiry}` : undefined} hint="IV(25Δ put) − IV(25Δ call) for the selected expiry. Positive: downside protection is priced richer." />
        <Metric label="25Δ butterfly" value={sk?.fly25 != null ? `${fmtNum(sk.fly25, 2)} pts` : "–"} sub={isFinite(chainIv) ? `ATM ${fmtNum(chainIv, 2)}%` : undefined} hint="Average 25Δ wing IV minus ATM IV: the price of tails (kurtosis)." />
      </div>

      <div className="grid grid-cols-12 gap-3">
        <Panel className="col-span-12 lg:col-span-7" title={`Term structure · ${termOk.symbol}`} right={<SourceBadge source={termOk.source} asOf={termOk.asOf} />}>
          <div className="h-[260px]" role="img" aria-label="ATM implied volatility by expiry">
            <ResponsiveContainer>
              <ComposedChart data={pts} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                <CartesianGrid stroke={gridStroke} strokeDasharray="3 3" />
                <XAxis dataKey="expiry" tick={axisTick} />
                <YAxis yAxisId="iv" tick={axisTick} width={44} domain={["auto", "auto"]} tickFormatter={(v) => `${v}%`} />
                <YAxis yAxisId="st" orientation="right" tick={axisTick} width={52} tickFormatter={(v) => fmtNum(v, 0)} />
                <Tooltip contentStyle={tooltipStyle} formatter={(v, n) => (n === "ATM straddle" ? fmtNum(Number(v), 1) : `${fmtNum(Number(v), 2)}%`)} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar yAxisId="st" dataKey="straddle" name="ATM straddle" fill="#38bdf8" fillOpacity={0.18} isAnimationActive={false} />
                <Line yAxisId="iv" dataKey="atmIv" name="ATM IV" stroke="#38bdf8" strokeWidth={2} dot isAnimationActive={false} />
                <Line yAxisId="iv" dataKey="skew25" name="25Δ RR" stroke="#f5a524" strokeWidth={1.5} dot={false} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <table className="tbl text-[11.5px]">
            <thead><tr><th>Expiry</th><th>Days</th><th>Forward</th><th>ATM IV</th><th>Straddle</th><th>±1σ move</th><th>25Δ RR</th><th>25Δ fly</th><th>Fwd vol from prev.</th></tr></thead>
            <tbody>
              {pts.map((p, i) => (
                <tr key={p.expiry}>
                  <td>{p.expiry}</td>
                  <td className="mono">{fmtNum(p.days, 1)}</td>
                  <td className="mono">{fmtNum(p.forward)}</td>
                  <td className="mono font-semibold">{fmtNum(p.atmIv, 2)}%</td>
                  <td className="mono">{fmtNum(p.straddle, 1)}</td>
                  <td className="mono">±{fmtNum(p.forward * (p.atmIv / 100) * Math.sqrt(p.days / 365), 0)}</td>
                  <td className="mono">{p.skew25 === null || p.skew25 === undefined ? "–" : fmtNum(p.skew25, 2)}</td>
                  <td className="mono">{p.fly25 === null || p.fly25 === undefined ? "–" : fmtNum(p.fly25, 2)}</td>
                  <td className="mono">{i === 0 ? "–" : fwd[i - 1]?.vol == null ? <span className="text-down" title="Total variance falls: calendar arbitrage or stale quotes">n/a</span> : `${fmtNum(fwd[i - 1].vol, 2)}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>

        <Panel className="col-span-12 lg:col-span-5" title="Volatility surface (ATM IV %, by moneyness)" subtitle="Strike as % of each expiry's forward; blank where no strikes are quoted">
          <div className="overflow-auto">
            <table className="tbl text-[11.5px]">
              <thead><tr><th>Expiry</th>{SURFACE_BUCKETS.map((b) => <th key={b}>{b === 0 ? "ATM" : `${b > 0 ? "+" : ""}${b}%`}</th>)}</tr></thead>
              <tbody>
                {pts.map((p) => (
                  <tr key={p.expiry}>
                    <td className="whitespace-nowrap">{p.expiry}</td>
                    {SURFACE_BUCKETS.map((b) => {
                      const v = p.surface[String(b)];
                      return <td key={b} className={clsx("mono !text-center", b === 0 && "font-semibold")} style={{ background: heat(v) }}>{v === null ? "" : fmtNum(v, 1)}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="text-muted text-[11px] mb-1 mt-2">Smile · {chain?.expiry ?? "–"}</div>
          {chain ? <SmileChart points={smile} spot={refPrice(chain)} height={200} /> : null}
        </Panel>
      </div>

      <Panel title="30-day IV vs realised volatility (1 year)" right={histOk && <SourceBadge source={histOk.source} asOf={histOk.asOf} />}>
        {!histOk ? <PageLoading label="Loading history…" /> : rolling.length < 5 ? (
          <div className="text-muted text-[12px] py-4">
            History builds as the server records live data: one 30-day IV reading per session is stored on disk (FNO_DATA_DIR). IV rank and percentile become meaningful after a few weeks of sessions.
          </div>
        ) : (
          <SimpleLine data={rolling} x="date" height={240} yFmt={(v) => `${fmtNum(v, 1)}%`} series={[{ key: "iv", name: "30-day IV", color: "#38bdf8" }, { key: "rv20", name: "Realised 20d", color: "#f5a524" }]} />
        )}
        <div className="text-[11px] text-muted">
          Realised vol is close-to-close, annualised with 252 sessions. A persistent IV premium over realised is normal (sellers are paid for gap risk); extremes in IV rank flag when options are unusually cheap or rich.
        </div>
      </Panel>
    </div>
  );
}
