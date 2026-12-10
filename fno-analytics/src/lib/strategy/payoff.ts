// Strategy valuation: payoff curves, extremes, breakevens, probabilities, Greeks.
//
// Model
//  - Each option leg is valued with generalized Black-Scholes on spot with cost of carry `b`
//    (equivalently Black-76 on the leg's own forward F = S·e^{bT}). `b` comes from the market
//    (futures or put-call parity), so later-expiry legs and futures carry the right basis.
//  - A futures leg is worth S·e^{bT_remaining}: it converges to spot at its expiry.
//  - "At expiry" means the nearest expiry among the active legs. Legs expiring then settle at
//    intrinsic; later legs (calendars, diagonals, far futures) are repriced at their remaining time.
//  - When every option leg shares that nearest expiry the expiry payoff is piecewise-linear in S,
//    so max profit/loss and breakevens are computed exactly from the strikes (kinks).

import { bsmGreeks, bsmPrice } from "../pricing/bsm";
import { normCdf } from "../pricing/normal";
import { yearsToExpiry } from "../pricing/black76";
import { estimateMargin } from "../margin/span";
import type { Leg, PayoffPoint, PositionGreeks, Strategy, StrategyMetrics, WhatIf } from "./types";

const DAY = 24 * 3600 * 1000;
const SAME_EXPIRY_DAYS = 0.01;
const DEFAULT_WHATIF: WhatIf = { targetDays: 0, ivShift: 0, rate: 6.5 };

export function activeLegs(s: Strategy): Leg[] {
  return s.legs.filter((l) => !l.disabled && l.lots > 0);
}

export function legSign(l: Leg): number {
  return l.side === "BUY" ? 1 : -1;
}

export function legQty(l: Leg, lotSize: number): number {
  return l.lots * lotSize;
}

export function carryOf(s: Strategy, w: WhatIf): number {
  return s.carry !== undefined && isFinite(s.carry) ? s.carry : w.rate / 100;
}

function legSigma(l: Leg, w: WhatIf): number {
  return Math.max((l.iv + w.ivShift) / 100, 0.005);
}

/** Intrinsic value per unit at settlement S (futures settle at S). */
export function intrinsic(l: Leg, S: number): number {
  if (l.instrument === "FUT") return S;
  if (l.instrument === "CE") return Math.max(S - l.strike, 0);
  return Math.max(l.strike - S, 0);
}

/** Theoretical value of a leg per unit when spot is S, `atDays` days from `now`. */
export function legValueAt(l: Leg, S: number, now: Date, atDays: number, w: WhatIf, carry = w.rate / 100): number {
  const T = Math.max(yearsToExpiry(l.expiry, now) - atDays / 365, 0);
  if (l.instrument === "FUT") return S * Math.exp(carry * T);
  return bsmPrice(l.instrument, S, l.strike, T, w.rate / 100, carry, legSigma(l, w));
}

/** Days from now to the nearest expiry among active legs (0 if none). */
export function horizonDays(s: Strategy, now = new Date()): number {
  const legs = activeLegs(s);
  if (!legs.length) return 0;
  return Math.min(...legs.map((l) => yearsToExpiry(l.expiry, now) * 365));
}

/** True when no option leg expires after the horizon (expiry payoff is piecewise-linear in S). */
export function isSingleExpiry(s: Strategy, now = new Date()): boolean {
  const h = horizonDays(s, now);
  return activeLegs(s).every((l) => l.instrument === "FUT" || yearsToExpiry(l.expiry, now) * 365 - h < SAME_EXPIRY_DAYS);
}

/** P&L at the nearest expiry among the legs (see module notes). */
export function pnlAtExpiry(s: Strategy, S: number, w: WhatIf = DEFAULT_WHATIF, now = new Date()): number {
  const legs = activeLegs(s);
  if (!legs.length) return 0;
  const h = horizonDays(s, now);
  const carry = carryOf(s, w);
  let total = 0;
  for (const l of legs) {
    const q = legQty(l, s.lotSize);
    const remaining = yearsToExpiry(l.expiry, now) * 365 - h;
    const settle = remaining < SAME_EXPIRY_DAYS ? intrinsic(l, S) : legValueAt(l, S, now, h, w, carry);
    total += legSign(l) * q * (settle - l.price);
  }
  return total;
}

/** P&L on the target date (w.targetDays from now) with every leg repriced at shifted IV. */
export function pnlAtTarget(s: Strategy, S: number, now: Date, w: WhatIf): number {
  const carry = carryOf(s, w);
  let total = 0;
  for (const l of activeLegs(s)) {
    total += legSign(l) * legQty(l, s.lotSize) * (legValueAt(l, S, now, w.targetDays, w, carry) - l.price);
  }
  return total;
}

/** Payoff curve across ±rangePct around spot. */
export function payoffCurve(s: Strategy, spot: number, w: WhatIf, now = new Date(), points = 161, rangePct = 0.12): PayoffPoint[] {
  const lo = spot * (1 - rangePct), hi = spot * (1 + rangePct);
  const out: PayoffPoint[] = [];
  for (let i = 0; i < points; i++) {
    const S = lo + ((hi - lo) * i) / (points - 1);
    out.push({ spot: S, expiry: pnlAtExpiry(s, S, w, now), target: pnlAtTarget(s, S, now, w) });
  }
  return out;
}

function strikesOf(s: Strategy): number[] {
  return [...new Set(activeLegs(s).filter((l) => l.instrument !== "FUT").map((l) => l.strike))].sort((a, b) => a - b);
}

/** Evaluation points for the expiry payoff: 0+, every strike, and (for non-linear payoffs) a dense grid. */
function evalPoints(s: Strategy, spot: number, single: boolean): number[] {
  // Single-expiry payoffs settle at intrinsic, which is defined at S = 0 (the true lower end).
  const pts = new Set<number>([single ? 0 : spot * 1e-4, ...strikesOf(s), spot]);
  const n = single ? 0 : 1500;
  for (let i = 0; i <= n; i++) pts.add(spot * (0.02 + (2.98 * i) / n));
  pts.add(spot * 5);
  return [...pts].filter((x) => x >= 0).sort((a, b) => a - b);
}

/** Max profit / max loss of the expiry payoff over S ∈ (0, ∞). */
export function payoffExtremes(s: Strategy, spot: number, w: WhatIf = DEFAULT_WHATIF, now = new Date()) {
  const single = isSingleExpiry(s, now);
  const pts = evalPoints(s, spot, single);
  const vals = pts.map((S) => pnlAtExpiry(s, S, w, now));
  // Tail slope far above every strike: positive = profit grows without bound, negative = loss does.
  const ref = Math.max(spot, ...strikesOf(s));
  const a = ref * 20, b = ref * 40;
  const va = pnlAtExpiry(s, a, w, now), vb = pnlAtExpiry(s, b, w, now);
  const slope = (vb - va) / (b - a);
  const eps = 1e-6 * Math.max(1, s.lotSize);
  vals.push(va);
  let maxP = Math.max(...vals), minP = Math.min(...vals);
  if (Math.abs(maxP) < 1e-6) maxP = 0;
  if (Math.abs(minP) < 1e-6) minP = 0;
  return {
    maxProfit: slope > eps ? ("Unlimited" as const) : maxP,
    maxLoss: slope < -eps ? ("Unlimited" as const) : minP,
    upSlope: slope,
  };
}

/** Breakevens of the expiry payoff: exact for single-expiry structures, bisection-refined otherwise. */
export function breakevens(s: Strategy, spot: number, w: WhatIf = DEFAULT_WHATIF, now = new Date()): number[] {
  if (!activeLegs(s).length) return [];
  const single = isSingleExpiry(s, now);
  const pts = evalPoints(s, spot, single);
  const f = (S: number) => pnlAtExpiry(s, S, w, now);
  const tol = 1e-7 * Math.max(1, s.lotSize);
  const sgn = (v: number) => (Math.abs(v) <= tol ? 0 : v > 0 ? 1 : -1);
  const out: number[] = [];
  let prevS = pts[0], prevV = f(prevS), prevSign = sgn(prevV);
  for (let i = 1; i < pts.length; i++) {
    const S = pts[i], V = f(S), sg = sgn(V);
    if (sg !== 0 && prevSign !== 0 && sg !== prevSign) {
      let be: number;
      if (single) {
        be = prevS + ((0 - prevV) * (S - prevS)) / (V - prevV);
      } else {
        let lo = prevS, hi = S, flo = prevV;
        for (let k = 0; k < 60; k++) {
          const mid = 0.5 * (lo + hi), fm = f(mid);
          if (Math.sign(fm) === Math.sign(flo)) { lo = mid; flo = fm; } else hi = mid;
        }
        be = 0.5 * (lo + hi);
      }
      out.push(Math.round(be * 100) / 100);
    }
    if (sg !== 0) { prevSign = sg; }
    prevS = S; prevV = V;
  }
  return out;
}

/** CDF of S_T under a lognormal with forward F, vol σ, horizon T years. */
export function lognormalCdf(F: number, sigma: number, T: number) {
  const sd = Math.max(sigma, 1e-4) * Math.sqrt(Math.max(T, 1e-6));
  return (x: number) => (x <= 0 ? 0 : normCdf((Math.log(x / F) + 0.5 * sd * sd) / sd));
}

/** Probability (0..1) that expiry P&L > 0, integrating the given CDF over the profitable intervals. */
export function probabilityFromCdf(s: Strategy, spot: number, bes: number[], cdf: (x: number) => number, w: WhatIf = DEFAULT_WHATIF, now = new Date()): number {
  if (!activeLegs(s).length) return 0;
  const edges = [0, ...[...bes].sort((a, b) => a - b), Infinity];
  let p = 0;
  for (let i = 0; i < edges.length - 1; i++) {
    const lo = edges[i], hi = edges[i + 1];
    const probe = lo === 0 && hi === Infinity ? spot : lo === 0 ? hi * 0.5 : hi === Infinity ? lo * 1.5 : 0.5 * (lo + hi);
    if (pnlAtExpiry(s, probe, w, now) > 0) p += (hi === Infinity ? 1 : cdf(hi)) - (lo === 0 ? 0 : cdf(lo));
  }
  return Math.min(Math.max(p, 0), 1);
}

/** Lognormal-weighted integral helper over z ∈ [-8, 8] (Simpson). */
function integrateLognormal(F: number, sigma: number, T: number, g: (S: number) => number, n = 800): number {
  const sd = Math.max(sigma, 1e-4) * Math.sqrt(Math.max(T, 1e-6));
  const a = -8, b = 8, h = (b - a) / n;
  let sum = 0;
  for (let i = 0; i <= n; i++) {
    const z = a + i * h;
    const S = F * Math.exp(-0.5 * sd * sd + sd * z);
    const wgt = i === 0 || i === n ? 1 : i % 2 ? 4 : 2;
    sum += wgt * g(S) * Math.exp(-0.5 * z * z);
  }
  return ((sum * h) / 3) / Math.sqrt(2 * Math.PI);
}

/**
 * E[g(S)] under an arbitrary CDF (e.g. the smile-implied one): midpoint sum of g over a log-spaced grid
 * spanning ±7σ, weighted by the CDF's increments. Mass outside the grid is assigned to the end points.
 */
export function integrateCdf(cdf: (x: number) => number, F: number, sigma: number, T: number, g: (S: number) => number, n = 800): number {
  const sd = Math.max(sigma, 0.05) * Math.sqrt(Math.max(T, 1e-6));
  const lo = F * Math.exp(-7 * sd), hi = F * Math.exp(7 * sd);
  let sum = 0;
  let prevX = lo, prevC = Math.min(Math.max(cdf(lo), 0), 1);
  sum += prevC * g(lo);
  for (let i = 1; i <= n; i++) {
    const x = lo * Math.pow(hi / lo, i / n);
    const c = Math.min(Math.max(cdf(x), prevC), 1);
    sum += (c - prevC) * g(Math.sqrt(prevX * x));
    prevX = x; prevC = c;
  }
  sum += (1 - prevC) * g(hi);
  return sum;
}

/** Probability of profit at expiry (%), lognormal at the given IV. Kept for callers that only need POP. */
export function probabilityOfProfit(s: Strategy, spot: number, ivPct: number, days: number, ratePct: number, carry?: number): number {
  const w: WhatIf = { targetDays: 0, ivShift: 0, rate: ratePct };
  const b = carry ?? ratePct / 100;
  const T = Math.max(days, 0.01) / 365;
  const cdf = lognormalCdf(spot * Math.exp(b * T), ivPct / 100, T);
  return probabilityFromCdf(s, spot, breakevens(s, spot, w), cdf, w) * 100;
}

/** Net position Greeks in rupee terms, evaluated on the target date with shifted IV. */
export function positionGreeks(s: Strategy, spot: number, w: WhatIf, now = new Date()): PositionGreeks {
  const g: PositionGreeks = { delta: 0, gamma: 0, theta: 0, vega: 0, rho: 0, vanna: 0, volga: 0, charm: 0 };
  const carry = carryOf(s, w);
  const r = w.rate / 100;
  for (const l of activeLegs(s)) {
    const q = legSign(l) * legQty(l, s.lotSize);
    const T = Math.max(yearsToExpiry(l.expiry, now) - w.targetDays / 365, 0);
    if (l.instrument === "FUT") {
      const grow = Math.exp(carry * T);
      g.delta += q * grow;
      g.theta += (q * -carry * spot * grow) / 365; // basis decays toward spot
      continue;
    }
    const gk = bsmGreeks(l.instrument, spot, l.strike, T, r, carry, legSigma(l, w));
    g.delta += q * gk.delta; g.gamma += q * gk.gamma; g.theta += q * gk.theta; g.vega += q * gk.vega; g.rho += q * gk.rho;
    g.vanna += q * gk.vanna; g.volga += q * gk.volga; g.charm += q * gk.charm;
  }
  return g;
}

/** Sensible chart range: ~3.5σ to the horizon, clamped to 3%..25%. */
export function chartRangePct(spot: number, atmIvPct: number, days: number): number {
  const sd = (atmIvPct / 100) * Math.sqrt(Math.max(days, 0.5) / 365);
  return Math.min(Math.max(3.5 * sd, 0.03), 0.25);
}

export interface MetricsOptions {
  /** Smile-implied risk-neutral CDF of S at the horizon, if available. */
  smileCdf?: (x: number) => number;
}

export function computeMetrics(s: Strategy, spot: number, atmIvPct: number, isIndex: boolean, w: WhatIf, now = new Date(), opts: MetricsOptions = {}): StrategyMetrics {
  const legs = activeLegs(s);
  const days = horizonDays(s, now);
  const T = Math.max(days, 0.01) / 365;
  const carry = carryOf(s, w);
  const sigma = Math.max((atmIvPct + w.ivShift) / 100, 0.01);
  const F = spot * Math.exp(carry * T);
  const ext = payoffExtremes(s, spot, w, now);
  const bes = breakevens(s, spot, w, now);
  const cdf = lognormalCdf(F, sigma, T);
  const pop = legs.length ? probabilityFromCdf(s, spot, bes, cdf, w, now) * 100 : 0;
  const popSmile = legs.length && opts.smileCdf ? probabilityFromCdf(s, spot, bes, opts.smileCdf, w, now) * 100 : null;
  const expectedValue = legs.length ? integrateLognormal(F, sigma, T, (S) => pnlAtExpiry(s, S, w, now)) : 0;
  const expectedValueSmile = legs.length && opts.smileCdf ? integrateCdf(opts.smileCdf, F, sigma, T, (S) => pnlAtExpiry(s, S, w, now)) : null;
  let probMaxProfit = 0;
  if (legs.length && typeof ext.maxProfit === "number" && ext.maxProfit > 0) {
    const thr = ext.maxProfit - Math.max(1, Math.abs(ext.maxProfit) * 0.002);
    probMaxProfit = integrateLognormal(F, sigma, T, (S) => (pnlAtExpiry(s, S, w, now) >= thr ? 1 : 0), 1600) * 100;
  }
  let netPremium = 0;
  for (const l of legs) if (l.instrument !== "FUT") netPremium += -legSign(l) * legQty(l, s.lotSize) * l.price;
  const margin = estimateMargin(s, spot, atmIvPct, isIndex, now, w.rate, carry);
  const { maxProfit, maxLoss } = ext;
  const rr = typeof maxProfit === "number" && typeof maxLoss === "number" && maxLoss < 0 ? maxProfit / -maxLoss : null;
  const rom = typeof maxProfit === "number" && margin.total > 0 ? (maxProfit / margin.total) * 100 : null;
  return {
    maxProfit,
    maxLoss,
    breakevens: bes,
    netPremium,
    rewardRisk: rr,
    pop,
    popSmile,
    probMaxProfit,
    expectedValue,
    expectedValueSmile,
    expectedMove1sd: spot * (atmIvPct / 100) * Math.sqrt(Math.max(days, 0) / 365),
    greeks: positionGreeks(s, spot, w, now),
    margin,
    returnOnMargin: rom,
    currentPnl: legs.length ? pnlAtTarget(s, spot, now, { ...w, targetDays: 0, ivShift: 0 }) : 0,
    daysToExpiry: days,
    singleExpiry: isSingleExpiry(s, now),
  };
}

/** Greeks of the whole position as a function of spot (for Greeks charts). */
export function greeksCurve(s: Strategy, spot: number, w: WhatIf, now = new Date(), points = 81, rangePct = 0.1) {
  const lo = spot * (1 - rangePct), hi = spot * (1 + rangePct);
  const out: ({ spot: number } & PositionGreeks)[] = [];
  for (let i = 0; i < points; i++) {
    const S = lo + ((hi - lo) * i) / (points - 1);
    out.push({ spot: S, ...positionGreeks(s, S, w, now) });
  }
  return out;
}

/** Payoff table at given price levels. */
export function payoffTable(s: Strategy, levels: number[], w: WhatIf, now = new Date()) {
  return levels.map((S) => ({ spot: S, target: pnlAtTarget(s, S, now, w), expiry: pnlAtExpiry(s, S, w, now) }));
}

/** P&L grid over spot levels × days from now (rows = days, cols = spots). */
export function scenarioGrid(s: Strategy, spots: number[], days: number[], w: WhatIf, now = new Date()): number[][] {
  return days.map((d) => spots.map((S) => pnlAtTarget(s, S, now, { ...w, targetDays: d })));
}

export const msPerDay = DAY;
