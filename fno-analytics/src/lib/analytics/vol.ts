import type { Chain, ChainRow } from "../types";
import { atmStrike } from "./oi";

/** IV smile points for a chain: per strike, CE IV, PE IV and the OTM-side IV. */
export function ivSmile(rows: ChainRow[], spot: number) {
  return rows
    .map((r) => {
      const ce = r.CE?.ivCalc ?? r.CE?.iv ?? NaN;
      const pe = r.PE?.ivCalc ?? r.PE?.iv ?? NaN;
      const otm = r.strike >= spot ? ce : pe;
      return { strike: r.strike, ce: isFinite(ce) && ce > 0 ? ce : null, pe: isFinite(pe) && pe > 0 ? pe : null, otm: isFinite(otm) && otm > 0 ? otm : null };
    })
    .filter((p) => p.ce !== null || p.pe !== null);
}

/** ATM IV (average of CE and PE at the ATM strike). */
export function atmIV(chain: Chain): number {
  const k = atmStrike(chain.rows, chain.futures ?? chain.spot);
  const r = chain.rows.find((x) => x.strike === k);
  const vals = [r?.CE?.ivCalc ?? r?.CE?.iv, r?.PE?.ivCalc ?? r?.PE?.iv].filter((v): v is number => !!v && isFinite(v) && v > 0);
  if (!vals.length) return NaN;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

/** Straddle price by strike (CE + PE LTP). */
export function straddleCurve(rows: ChainRow[]) {
  return rows
    .filter((r) => r.CE && r.PE && r.CE.ltp > 0 && r.PE.ltp > 0)
    .map((r) => ({ strike: r.strike, straddle: r.CE!.ltp + r.PE!.ltp, ce: r.CE!.ltp, pe: r.PE!.ltp }));
}

/** 25-delta risk reversal / skew: IV(25d put) - IV(25d call), using nearest deltas. */
export function skew25d(rows: ChainRow[]): number | null {
  let bestC: ChainRow | undefined, bestP: ChainRow | undefined;
  let dc = Infinity, dp = Infinity;
  for (const r of rows) {
    if (r.CE?.delta !== undefined) {
      const d = Math.abs(r.CE.delta - 0.25);
      if (d < dc) { dc = d; bestC = r; }
    }
    if (r.PE?.delta !== undefined) {
      const d = Math.abs(r.PE.delta + 0.25);
      if (d < dp) { dp = d; bestP = r; }
    }
  }
  const ivc = bestC?.CE?.ivCalc ?? bestC?.CE?.iv;
  const ivp = bestP?.PE?.ivCalc ?? bestP?.PE?.iv;
  if (!ivc || !ivp) return null;
  return ivp - ivc;
}

/** Expected move = S * IV * sqrt(days/365). IV in %. */
export function expectedMove(spot: number, ivPct: number, days: number): number {
  return spot * (ivPct / 100) * Math.sqrt(Math.max(days, 0) / 365);
}

/** IV rank and percentile from a history of IV values (%). */
export function ivRankPercentile(current: number, history: number[]) {
  if (!history.length || !isFinite(current)) return { rank: NaN, percentile: NaN };
  const lo = Math.min(...history), hi = Math.max(...history);
  const rank = hi > lo ? ((current - lo) / (hi - lo)) * 100 : 50;
  const below = history.filter((h) => h < current).length;
  return { rank, percentile: (below / history.length) * 100 };
}
