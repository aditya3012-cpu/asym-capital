import type { Chain, ChainRow } from "../types";
import { black76Price } from "../pricing/black76";
import { atmStrike } from "./oi";

const ivOf = (q: { ivCalc?: number; iv: number } | undefined): number | null => {
  const v = q?.ivCalc ?? (q && q.iv > 0 ? q.iv : undefined);
  return v !== undefined && isFinite(v) && v > 0 ? v : null;
};

/** Reference price for moneyness: the chain's forward if known, else futures, else spot. */
export function refPrice(chain: Pick<Chain, "spot" | "futures" | "forward">): number {
  return chain.forward ?? chain.futures ?? chain.spot;
}

/** IV smile points per strike: CE IV, PE IV and the OTM-side IV (calls above the forward, puts below). */
export function ivSmile(rows: ChainRow[], ref: number) {
  return rows
    .map((r) => {
      const ce = ivOf(r.CE), pe = ivOf(r.PE);
      const otm = r.strike >= ref ? ce ?? pe : pe ?? ce;
      return { strike: r.strike, ce, pe, otm };
    })
    .filter((p) => p.ce !== null || p.pe !== null);
}

export interface SmilePoint { k: number; strike: number; iv: number } // k = ln(K/F), iv in %

/**
 * Cleaned OTM smile: OTM-side IV per strike, dropping illiquid/zero quotes and isolated spikes
 * (a point more than 40% away from the median of its neighbours), then lightly smoothed.
 */
export function cleanSmile(rows: ChainRow[], F: number): SmilePoint[] {
  const raw = rows
    .map((r) => {
      const q = r.strike >= F ? r.CE : r.PE;
      const iv = ivOf(q);
      return iv !== null && q && q.ltp > 0 ? { k: Math.log(r.strike / F), strike: r.strike, iv } : null;
    })
    .filter((p): p is SmilePoint => p !== null)
    .sort((a, b) => a.k - b.k);
  const kept = raw.filter((p, i) => {
    const nb = raw.slice(Math.max(0, i - 2), i + 3).filter((_, j) => j !== Math.min(i, 2)).map((x) => x.iv).sort((a, b) => a - b);
    if (nb.length < 2) return true;
    const med = nb[nb.length >> 1];
    return Math.abs(p.iv - med) / med < 0.4;
  });
  return kept.map((p, i) => {
    const a = kept[i - 1]?.iv ?? p.iv, c = kept[i + 1]?.iv ?? p.iv;
    return { ...p, iv: 0.25 * a + 0.5 * p.iv + 0.25 * c };
  });
}

/** Linear interpolation of IV (%) at log-moneyness k with flat extrapolation. */
export function smileAt(smile: SmilePoint[], k: number): number {
  if (!smile.length) return NaN;
  if (k <= smile[0].k) return smile[0].iv;
  const last = smile[smile.length - 1];
  if (k >= last.k) return last.iv;
  let i = 1;
  while (smile[i].k < k) i++;
  const a = smile[i - 1], b = smile[i];
  return a.iv + ((b.iv - a.iv) * (k - a.k)) / (b.k - a.k);
}

/** ATM IV (%), interpolated at the forward from the cleaned smile; falls back to the ATM strike's average. */
export function atmIV(chain: Chain): number {
  const F = refPrice(chain);
  const smile = cleanSmile(chain.rows, F);
  if (smile.length >= 2) {
    const v = smileAt(smile, 0);
    if (isFinite(v) && v > 0) return v;
  }
  const k = atmStrike(chain.rows, F);
  const r = chain.rows.find((x) => x.strike === k);
  const vals = [ivOf(r?.CE), ivOf(r?.PE)].filter((v): v is number => v !== null);
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : NaN;
}

/** Straddle price by strike (CE + PE LTP). */
export function straddleCurve(rows: ChainRow[]) {
  return rows
    .filter((r) => r.CE && r.PE && r.CE.ltp > 0 && r.PE.ltp > 0)
    .map((r) => ({ strike: r.strike, straddle: r.CE!.ltp + r.PE!.ltp, ce: r.CE!.ltp, pe: r.PE!.ltp }));
}

/**
 * ATM straddle (strike nearest the forward) and the moves it implies. Under a normal approximation
 * the ATM straddle ≈ F·σ√T·√(2/π), so the straddle price equals the market's expected *absolute*
 * move, and the 1σ move is straddle·√(π/2) ≈ 1.25 × straddle.
 */
export function atmStraddle(chain: Chain) {
  const k = atmStrike(chain.rows, refPrice(chain));
  const r = chain.rows.find((x) => x.strike === k);
  if (!r?.CE || !r?.PE || r.CE.ltp <= 0 || r.PE.ltp <= 0) return undefined;
  const price = r.CE.ltp + r.PE.ltp;
  return { strike: k, price, meanAbsMove: price, oneSigma: price * Math.sqrt(Math.PI / 2) };
}

/** IV (%) at a given option delta, interpolating along the calls (delta>0) or puts (delta<0). */
export function ivAtDelta(rows: ChainRow[], target: number): number | null {
  const side = target > 0 ? "CE" : "PE";
  const pts = rows
    .map((r) => r[side])
    .filter((q): q is NonNullable<typeof q> => !!q && q.delta !== undefined && ivOf(q) !== null && q.ltp > 0)
    .map((q) => ({ d: q.delta as number, iv: ivOf(q) as number }))
    .sort((a, b) => a.d - b.d);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if ((a.d - target) * (b.d - target) <= 0 && a.d !== b.d) return a.iv + ((b.iv - a.iv) * (target - a.d)) / (b.d - a.d);
  }
  return null;
}

/** 25-delta skew metrics: skew = IV(25Δ put) − IV(25Δ call) (positive = puts richer); fly = wings avg − ATM. */
export function skewMetrics(chain: Chain) {
  const c25 = ivAtDelta(chain.rows, 0.25), p25 = ivAtDelta(chain.rows, -0.25);
  const c10 = ivAtDelta(chain.rows, 0.1), p10 = ivAtDelta(chain.rows, -0.1);
  const atm = atmIV(chain);
  return {
    call25: c25,
    put25: p25,
    skew25: c25 !== null && p25 !== null ? p25 - c25 : null,
    fly25: c25 !== null && p25 !== null && isFinite(atm) ? (c25 + p25) / 2 - atm : null,
    skew10: c10 !== null && p10 !== null ? p10 - c10 : null,
  };
}

/** Back-compat: 25Δ put-minus-call skew in vol points. */
export function skew25d(rows: ChainRow[]): number | null {
  const c = ivAtDelta(rows, 0.25), p = ivAtDelta(rows, -0.25);
  return c !== null && p !== null ? p - c : null;
}

/** Expected move = S · IV · √(days/365). IV in %. */
export function expectedMove(spot: number, ivPct: number, days: number): number {
  if (!isFinite(ivPct)) return NaN;
  return spot * (ivPct / 100) * Math.sqrt(Math.max(days, 0) / 365);
}

/** IV rank and percentile from a history of IV values (%). */
export function ivRankPercentile(current: number, history: number[]) {
  const h = history.filter((x) => isFinite(x) && x > 0);
  if (!h.length || !isFinite(current)) return { rank: NaN, percentile: NaN, low: NaN, high: NaN, n: h.length };
  const lo = Math.min(...h), hi = Math.max(...h);
  const rank = hi > lo ? Math.min(Math.max(((current - lo) / (hi - lo)) * 100, 0), 100) : 50;
  const below = h.filter((x) => x < current).length;
  return { rank, percentile: (below / h.length) * 100, low: lo, high: hi, n: h.length };
}

/**
 * Risk-neutral CDF of the underlying at expiry implied by the smile (Breeden-Litzenberger):
 *   P(S_T ≤ K) = 1 + e^{rT} ∂C/∂K, with C priced by Black-76 at the smile vol σ(K).
 * Tabulated on a grid, forced monotone in [0, 1], then linearly interpolated.
 */
export function smileCdf(smile: SmilePoint[], F: number, T: number, r: number): ((x: number) => number) | undefined {
  if (smile.length < 4 || !(T > 0) || !(F > 0)) return undefined;
  const atm = smileAt(smile, 0) / 100;
  const sd = Math.max(atm, 0.05) * Math.sqrt(T);
  const lo = F * Math.exp(-7 * sd), hi = F * Math.exp(7 * sd);
  const n = 400;
  const call = (K: number) => black76Price("CE", F, K, T, r, Math.max(smileAt(smile, Math.log(K / F)) / 100, 0.01));
  const xs: number[] = [], ys: number[] = [];
  let prev = 0;
  for (let i = 0; i <= n; i++) {
    const K = lo * Math.pow(hi / lo, i / n);
    const h = K * 1e-3;
    let p = 1 + (Math.exp(r * T) * (call(K + h) - call(K - h))) / (2 * h);
    p = Math.min(Math.max(p, prev), 1);
    xs.push(K); ys.push(p); prev = p;
  }
  return (x: number) => {
    if (x <= 0) return 0;
    if (x <= xs[0]) return ys[0] * (x / xs[0]);
    if (x >= xs[n]) return 1;
    let a = 0, b = n;
    while (b - a > 1) { const m = (a + b) >> 1; if (xs[m] <= x) a = m; else b = m; }
    return ys[a] + ((ys[b] - ys[a]) * (x - xs[a])) / (xs[b] - xs[a]);
  };
}
