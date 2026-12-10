import { black76Greeks, black76Price, normCdf, yearsToExpiry } from "../pricing/black76";
import type { Leg, MarginEstimate, PayoffPoint, Strategy, StrategyMetrics, WhatIf } from "./types";

const DAY = 24 * 3600 * 1000;

export function legSign(l: Leg): number {
  return l.side === "BUY" ? 1 : -1;
}

export function legQty(l: Leg, lotSize: number): number {
  return l.lots * lotSize;
}

/** Intrinsic value per unit at settlement S. */
export function intrinsic(l: Leg, S: number): number {
  if (l.instrument === "FUT") return S;
  if (l.instrument === "CE") return Math.max(S - l.strike, 0);
  return Math.max(l.strike - S, 0);
}

/**
 * P&L at the nearest expiry among the legs. Legs expiring then settle at intrinsic; legs with a later
 * expiry (calendars, diagonals) are repriced with Black-76 at their remaining time and entry IV.
 */
export function pnlAtExpiry(s: Strategy, S: number, now: Date = new Date(), ratePct = 6.5): number {
  const nearestYears = s.legs.reduce((m, l) => (l.instrument === "FUT" ? m : Math.min(m, yearsToExpiry(l.expiry, now))), Infinity);
  const nearestDays = isFinite(nearestYears) ? nearestYears * 365 : 0;
  let total = 0;
  for (const l of s.legs) {
    const q = legQty(l, s.lotSize);
    let settle: number;
    if (l.instrument === "FUT") settle = S;
    else if (yearsToExpiry(l.expiry, now) * 365 - nearestDays < 0.01) settle = intrinsic(l, S);
    else settle = legValueAt(l, S, now, nearestDays, { targetDays: nearestDays, ivShift: 0, rate: ratePct });
    total += legSign(l) * q * (settle - l.price);
  }
  return total;
}

/** Theoretical value of a leg per unit at spot S, `t` years from now, with IV shift. */
export function legValueAt(l: Leg, S: number, now: Date, atDays: number, w: WhatIf): number {
  if (l.instrument === "FUT") return S; // treat futures = spot for payoff (basis ignored at target)
  const T = Math.max(yearsToExpiry(l.expiry, now) - atDays / 365, 0);
  const sigma = Math.max((l.iv + w.ivShift) / 100, 0.01);
  const r = w.rate / 100;
  const F = S * Math.exp(r * T); // forward
  return black76Price(l.instrument, F, l.strike, T, r, sigma);
}

export function pnlAtTarget(s: Strategy, S: number, now: Date, w: WhatIf): number {
  let total = 0;
  for (const l of s.legs) {
    const q = legQty(l, s.lotSize);
    total += legSign(l) * q * (legValueAt(l, S, now, w.targetDays, w) - l.price);
  }
  return total;
}

/** Build a payoff curve across a spot range. */
export function payoffCurve(s: Strategy, spot: number, w: WhatIf, now = new Date(), points = 161, rangePct = 0.12): PayoffPoint[] {
  const lo = spot * (1 - rangePct), hi = spot * (1 + rangePct);
  const out: PayoffPoint[] = [];
  for (let i = 0; i < points; i++) {
    const S = lo + ((hi - lo) * i) / (points - 1);
    out.push({ spot: S, expiry: pnlAtExpiry(s, S), target: pnlAtTarget(s, S, now, w) });
  }
  return out;
}

/** Breakevens = zero crossings of expiry payoff, found on a fine grid and refined linearly. */
export function breakevens(s: Strategy, spot: number, rangePct = 0.3): number[] {
  const lo = spot * (1 - rangePct), hi = spot * (1 + rangePct);
  const n = 2000;
  const bes: number[] = [];
  let prevS = lo, prevP = pnlAtExpiry(s, lo);
  for (let i = 1; i <= n; i++) {
    const S = lo + ((hi - lo) * i) / n;
    const P = pnlAtExpiry(s, S);
    if ((prevP < 0 && P >= 0) || (prevP > 0 && P <= 0)) {
      const be = prevS + ((0 - prevP) * (S - prevS)) / (P - prevP);
      bes.push(Math.round(be * 100) / 100);
    }
    prevS = S; prevP = P;
  }
  return bes;
}

/** Net position Greeks (in rupee terms per 1pt / per day / per vol point). */
export function positionGreeks(s: Strategy, spot: number, w: WhatIf, now = new Date()) {
  const g = { delta: 0, gamma: 0, theta: 0, vega: 0, rho: 0 };
  for (const l of s.legs) {
    const q = legSign(l) * legQty(l, s.lotSize);
    if (l.instrument === "FUT") { g.delta += q; continue; }
    const T = yearsToExpiry(l.expiry, now);
    const r = w.rate / 100;
    const F = spot * Math.exp(r * T);
    const sigma = Math.max((l.iv + w.ivShift) / 100, 0.01);
    const gk = black76Greeks(l.instrument, F, l.strike, T, r, sigma);
    g.delta += q * gk.delta; g.gamma += q * gk.gamma; g.theta += q * gk.theta; g.vega += q * gk.vega; g.rho += q * gk.rho;
  }
  return g;
}

/** Does the payoff slope keep rising/falling beyond the range (unlimited)? */
function tailSlopes(s: Strategy) {
  let up = 0, down = 0; // net exposure far above / far below
  for (const l of s.legs) {
    const q = legSign(l) * legQty(l, s.lotSize);
    if (l.instrument === "FUT") { up += q; down -= q; }
    else if (l.instrument === "CE") up += q;
    else down += q; // long put (q>0) gains as S falls; short put (q<0) loses
  }
  return { up, down }; // positive = profit grows unboundedly in that direction, negative = loss unbounded
}

/** Probability of profit at expiry under lognormal with ATM IV; integrates over a fine grid. */
export function probabilityOfProfit(s: Strategy, spot: number, ivPct: number, days: number, ratePct: number): number {
  const T = Math.max(days, 0.01) / 365;
  const sigma = Math.max(ivPct / 100, 0.01);
  const mu = Math.log(spot) + (ratePct / 100 - 0.5 * sigma * sigma) * T;
  const sd = sigma * Math.sqrt(T);
  // integrate P&L>0 over log-space grid from -5sd..+5sd
  const n = 1200;
  let prob = 0;
  let prevZ = -5, prevPos = pnlAtExpiry(s, Math.exp(mu + prevZ * sd)) > 0;
  for (let i = 1; i <= n; i++) {
    const z = -5 + (10 * i) / n;
    const S = Math.exp(mu + z * sd);
    const pos = pnlAtExpiry(s, S) > 0;
    if (pos && prevPos) prob += normCdf(z) - normCdf(prevZ);
    else if (pos !== prevPos) prob += 0.5 * (normCdf(z) - normCdf(prevZ));
    prevZ = z; prevPos = pos;
  }
  return Math.min(Math.max(prob * 100, 0), 100);
}

/**
 * SPAN-style margin approximation, calibrated to published broker margins (Nov 2026):
 * naked short index option ≈ 6.5–8% of notional, short straddle ≈ 8–10%, iron condor ≈ 2.5–3.5%,
 * credit spread ≈ 1.6–2%. Method: 16 price/vol scenarios (price ±1/3, ±2/3, ±3/3 of scan range × vol
 * up/down, plus two extreme moves at 35% weight); scan range = max(5% index / 10% stock, 3.5σ√2 one-day);
 * vol scan = max(4%, 25% of IV). Floor: short-option minimum charge (3% / 7.5%) on *net* short options.
 * ELM 2% / 3.5% on futures + short-option notional, halved for short options covered by a long option of
 * the same type. Net long premium is paid upfront.
 */
export function estimateMargin(s: Strategy, spot: number, ivPct: number, isIndex: boolean, now = new Date(), ratePct = 6.5): MarginEstimate {
  const legs = s.legs;
  if (!legs.length) return { span: 0, exposure: 0, premium: 0, total: 0, note: "No legs" };
  const sigma = Math.max(ivPct / 100, 0.08);
  const oneDay = sigma / Math.sqrt(252);
  const minScan = isIndex ? 0.05 : 0.10;
  const scan = Math.max(minScan, 3.5 * oneDay * Math.SQRT2);
  const volScan = Math.max(0.04, 0.25 * sigma);
  const r = ratePct / 100;

  const value = (S: number, vs: number) => {
    let v = 0;
    for (const l of legs) {
      const q = legSign(l) * legQty(l, s.lotSize);
      if (l.instrument === "FUT") { v += q * S; continue; }
      const T = yearsToExpiry(l.expiry, now);
      const F = S * Math.exp(r * T);
      v += q * black76Price(l.instrument, F, l.strike, T, r, Math.max(sigma + vs, 0.01));
    }
    return v;
  };
  const base = value(spot, 0);
  let worst = 0;
  const fracs = [0, 1 / 3, -1 / 3, 2 / 3, -2 / 3, 1, -1];
  for (const f of fracs) for (const vs of [volScan, -volScan]) {
    const loss = base - value(spot * (1 + f * scan), vs);
    worst = Math.max(worst, loss);
  }
  for (const f of [2, -2]) {
    const loss = 0.35 * (base - value(spot * (1 + f * scan), 0));
    worst = Math.max(worst, loss);
  }
  // Net short options per type (for SOMC) and hedged/unhedged short notional (for ELM)
  let futNotional = 0, longPremium = 0, shortPremium = 0;
  const shortQty = { CE: 0, PE: 0 }, longQty = { CE: 0, PE: 0 };
  for (const l of legs) {
    const q = legQty(l, s.lotSize);
    if (l.instrument === "FUT") { futNotional += q * spot; continue; }
    if (l.side === "SELL") { shortQty[l.instrument] += q; shortPremium += q * l.price; }
    else { longQty[l.instrument] += q; longPremium += q * l.price; }
  }
  let netShortQty = 0, hedgedShortQty = 0, nakedShortQty = 0;
  for (const t of ["CE", "PE"] as const) {
    const net = Math.max(shortQty[t] - longQty[t], 0);
    netShortQty += net;
    hedgedShortQty += shortQty[t] - net;
    nakedShortQty += net;
  }
  if (netShortQty === 0 && hedgedShortQty === 0 && futNotional === 0) {
    const prem = Math.round(longPremium);
    return { span: 0, exposure: 0, premium: prem, total: prem, note: "Long options only: you pay the premium; no SPAN or exposure margin." };
  }
  const somc = (isIndex ? 0.03 : 0.075) * netShortQty * spot;
  const futFloor = (isIndex ? 0.085 : 0.15) * futNotional; // futures SPAN floor observed at brokers
  const span = Math.max(worst, somc, futFloor);
  const elmRate = isIndex ? 0.02 : 0.035;
  const exposure = elmRate * (futNotional + nakedShortQty * spot) + 0.5 * elmRate * hedgedShortQty * spot;
  const premium = Math.max(longPremium - shortPremium, 0);
  const total = span + exposure + premium;
  return {
    span: Math.round(span),
    exposure: Math.round(exposure),
    premium: Math.round(premium),
    total: Math.round(total),
    note: `Margin is an estimate: 16-scenario SPAN (price scan ${(scan * 100).toFixed(1)}%, vol scan ${(volScan * 100).toFixed(1)}%) + ELM ${isIndex ? "2%" : "3.5%"} with hedge benefit; brokers typically differ by ±15% and add expiry-day margins.`,
  };
}

/** Sensible chart range: ~3.5σ to nearest expiry, clamped to 3%..25%. */
export function chartRangePct(spot: number, atmIvPct: number, days: number): number {
  const sd = (atmIvPct / 100) * Math.sqrt(Math.max(days, 0.5) / 365);
  return Math.min(Math.max(3.5 * sd, 0.03), 0.25);
}

export function computeMetrics(s: Strategy, spot: number, atmIvPct: number, isIndex: boolean, w: WhatIf, now = new Date()): StrategyMetrics {
  const curve = payoffCurve(s, spot, w, now, 241, 0.3);
  const tails = tailSlopes(s);
  const maxP = Math.max(...curve.map((p) => p.expiry));
  const minP = Math.min(...curve.map((p) => p.expiry));
  const maxProfit: number | "Unlimited" = tails.up > 0 || tails.down > 0 ? "Unlimited" : maxP;
  const maxLoss: number | "Unlimited" = tails.up < 0 || tails.down < 0 ? "Unlimited" : minP;
  let netPremium = 0;
  for (const l of s.legs) if (l.instrument !== "FUT") netPremium += -legSign(l) * legQty(l, s.lotSize) * l.price;
  const nearest = s.legs.reduce((m, l) => Math.min(m, yearsToExpiry(l.expiry, now) * 365), Infinity);
  const days = isFinite(nearest) ? nearest : 0;
  const pop = s.legs.length ? probabilityOfProfit(s, spot, atmIvPct, days, w.rate) : 0;
  const margin = estimateMargin(s, spot, atmIvPct, isIndex, now, w.rate);
  const rr = typeof maxProfit === "number" && typeof maxLoss === "number" && maxLoss < 0 ? maxProfit / -maxLoss : null;
  const rom = typeof maxProfit === "number" && margin.total > 0 ? (maxProfit / margin.total) * 100 : null;
  const w0: WhatIf = { ...w, targetDays: 0 };
  return {
    maxProfit,
    maxLoss,
    breakevens: breakevens(s, spot),
    netPremium,
    rewardRisk: rr,
    pop,
    expectedMove1sd: spot * (atmIvPct / 100) * Math.sqrt(Math.max(days, 0) / 365),
    greeks: positionGreeks(s, spot, w, now),
    margin,
    returnOnMargin: rom,
    currentPnl: s.legs.length ? pnlAtTarget(s, spot, now, w0) : 0,
    daysToExpiry: days,
  };
}

/** Greeks of the whole position as a function of spot (for Greeks charts). */
export function greeksCurve(s: Strategy, spot: number, w: WhatIf, now = new Date(), points = 81, rangePct = 0.1) {
  const lo = spot * (1 - rangePct), hi = spot * (1 + rangePct);
  const out: { spot: number; delta: number; gamma: number; theta: number; vega: number }[] = [];
  for (let i = 0; i < points; i++) {
    const S = lo + ((hi - lo) * i) / (points - 1);
    const g = positionGreeks(s, S, w, now);
    out.push({ spot: S, delta: g.delta, gamma: g.gamma, theta: g.theta, vega: g.vega });
  }
  return out;
}

/** Payoff table at given price levels. */
export function payoffTable(s: Strategy, levels: number[], w: WhatIf, now = new Date()) {
  return levels.map((S) => ({ spot: S, target: pnlAtTarget(s, S, now, w), expiry: pnlAtExpiry(s, S) }));
}

export const msPerDay = DAY;
