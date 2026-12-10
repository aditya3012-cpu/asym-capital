// Dealer gamma exposure (GEX) and delta-adjusted OI from an enriched chain.
//
// Convention (the usual one for index options): customers are net long puts and net short calls
// relative to dealers, so dealers are long call gamma and short put gamma. Per strike
//   GEX = Γ · OI · lot · S² · 1%   (rupees of delta change per 1% move), calls +, puts −.
// Positive total GEX: dealer hedging dampens moves (buy dips / sell rips). Negative: it amplifies.
// The gamma flip is the spot level where total GEX changes sign. This is a positioning heuristic:
// the real dealer book is not public.
//
// NSE reports option OI in contracts (lots), so OI is multiplied by the lot size to get units.

import { bsmGreeks } from "../pricing/bsm";
import { yearsToExpiry } from "../pricing/black76";
import { DEFAULT_RATE } from "../constants";
import type { Chain } from "../types";

export interface GexStrike { strike: number; call: number; put: number; net: number }

function sigmaOf(q: { ivCalc?: number; iv: number } | undefined): number {
  const v = q?.ivCalc ?? q?.iv ?? 0;
  return v > 0 ? v / 100 : NaN;
}

/** Total GEX (₹ per 1% move) if spot were at S, re-evaluating every strike's gamma. */
export function totalGexAt(chain: Chain, S: number, now = new Date(), r = DEFAULT_RATE): number {
  const T = yearsToExpiry(chain.expiry, now);
  if (!(T > 0)) return 0;
  const b = chain.carry ?? r;
  const lot = chain.lotSize || 1;
  let total = 0;
  for (const row of chain.rows) {
    for (const side of ["CE", "PE"] as const) {
      const q = row[side];
      const sig = sigmaOf(q);
      if (!q || !(q.oi > 0) || !isFinite(sig)) continue;
      const g = bsmGreeks(side, S, row.strike, T, r, b, sig).gamma;
      total += (side === "CE" ? 1 : -1) * g * q.oi * lot * S * S * 0.01;
    }
  }
  return total;
}

/** GEX by strike at the current spot, plus totals and the gamma-flip level. */
export function gexProfile(chain: Chain, now = new Date(), r = DEFAULT_RATE) {
  const S = chain.spot;
  const lot = chain.lotSize || 1;
  const byStrike: GexStrike[] = chain.rows.map((row) => {
    const g = (side: "CE" | "PE") => {
      const q = row[side];
      return q && q.gamma !== undefined && q.oi > 0 ? q.gamma * q.oi * lot * S * S * 0.01 : 0;
    };
    const call = g("CE"), put = -g("PE");
    return { strike: row.strike, call, put, net: call + put };
  });
  const total = byStrike.reduce((a, x) => a + x.net, 0);
  return { byStrike, total, flip: gammaFlip(chain, now, r) };
}

/** Spot level (within ±8% of spot) where total GEX crosses zero, nearest to spot; null if none. */
export function gammaFlip(chain: Chain, now = new Date(), r = DEFAULT_RATE): number | null {
  const S0 = chain.spot;
  if (!(S0 > 0)) return null;
  const n = 64;
  const xs: number[] = [], ys: number[] = [];
  for (let i = 0; i <= n; i++) {
    const S = S0 * (0.92 + (0.16 * i) / n);
    xs.push(S); ys.push(totalGexAt(chain, S, now, r));
  }
  let best: number | null = null;
  for (let i = 1; i <= n; i++) {
    if (ys[i - 1] === 0 || Math.sign(ys[i - 1]) === Math.sign(ys[i])) continue;
    let lo = xs[i - 1], hi = xs[i], flo = ys[i - 1];
    for (let k = 0; k < 40; k++) {
      const mid = 0.5 * (lo + hi), fm = totalGexAt(chain, mid, now, r);
      if (Math.sign(fm) === Math.sign(flo)) { lo = mid; flo = fm; } else hi = mid;
    }
    const x = 0.5 * (lo + hi);
    if (best === null || Math.abs(x - S0) < Math.abs(best - S0)) best = x;
  }
  return best === null ? null : Math.round(best * 100) / 100;
}

/**
 * Delta-adjusted OI (futures-equivalent units): Σ δ·OI·lot over calls and puts. SEBI has used
 * delta-based OI for position limits and the market-wide position limit since 2025.
 */
export function deltaAdjustedOi(chain: Chain) {
  const lot = chain.lotSize || 1;
  let calls = 0, puts = 0;
  for (const row of chain.rows) {
    if (row.CE?.delta !== undefined) calls += row.CE.delta * row.CE.oi * lot;
    if (row.PE?.delta !== undefined) puts += row.PE.delta * row.PE.oi * lot;
  }
  return { calls, puts, net: calls + puts };
}
