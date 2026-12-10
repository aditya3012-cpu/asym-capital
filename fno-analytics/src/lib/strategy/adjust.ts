import type { Chain, FuturesContract } from "../types";
import { atmIV } from "../analytics/vol";
import { expiryKey } from "../pricing/black76";
import { activeLegs, computeMetrics, legSign, pnlAtTarget } from "./payoff";
import { fillLegFromChain, newLegId, spacingUnit } from "./templates";
import type { Leg, Strategy, WhatIf } from "./types";

/**
 * Rule-based repair suggestions for an open position. Each suggestion returns the full leg list
 * after the change. A leg is never deleted: closing it adds an opposite leg at today's price, so the
 * realised P&L stays in the payoff and the before/after numbers are comparable.
 */
export type AdjustmentKind = "cap-upside" | "cap-downside" | "delta-hedge" | "roll-tested" | "take-profit" | "stop-loss";

export interface Adjustment {
  id: string;
  kind: AdjustmentKind;
  title: string;
  why: string;
  legsAfter: Leg[];
  before: Snapshot;
  after: Snapshot;
}

export interface Snapshot {
  maxLoss: number | "Unlimited";
  maxProfit: number | "Unlimited";
  pop: number;
  delta: number;
  margin: number;
}

export interface AdjustContext {
  strategy: Strategy;
  spot: number;
  now: Date;
  w: WhatIf;
  isIndex: boolean;
  chainFor: (expiry: string) => Chain | undefined;
  /** Chain for the nearest expiry; used for spacing and ATM IV. */
  chain: Chain;
  futures?: FuturesContract[];
  /** Take-profit threshold as a share of max profit (credit trades). Default 50%. */
  takeProfitPct?: number;
  /** Stop when the loss reaches this multiple of the credit received. Default 2×. */
  stopMultiple?: number;
}

const snap = (s: Strategy, ctx: AdjustContext): Snapshot => {
  const iv = atmIV(ctx.chain);
  const m = computeMetrics(s, ctx.spot, isFinite(iv) ? iv : 15, ctx.isIndex, { ...ctx.w, targetDays: 0, ivShift: 0 }, ctx.now);
  return { maxLoss: m.maxLoss, maxProfit: m.maxProfit, pop: m.pop, delta: m.greeks.delta, margin: m.margin.total };
};

/** Opposite leg at today's market price: holding both locks in the leg's P&L. */
function closingLeg(l: Leg, ctx: AdjustContext): Leg {
  const c = ctx.chainFor(l.expiry) ?? ctx.chain;
  const priced = fillLegFromChain({ ...l, id: newLegId(), side: l.side === "BUY" ? "SELL" : "BUY", disabled: undefined }, c, ctx.futures, ctx.now);
  return { ...priced, strike: l.instrument === "FUT" ? priced.strike : l.strike };
}

function nearestListed(chain: Chain, k: number, side: "CE" | "PE"): number | undefined {
  let best: number | undefined;
  for (const r of chain.rows) {
    if (!r[side] || !(r[side]!.ltp > 0)) continue;
    if (best === undefined || Math.abs(r.strike - k) < Math.abs(best - k)) best = r.strike;
  }
  return best;
}

/** P&L slopes beyond the strike range: units of P&L per point of spot as S→∞ and as S→0. */
export function tailSlopes(legs: Leg[]): { up: number; down: number } {
  let up = 0, down = 0;
  for (const l of legs) {
    const q = legSign(l) * l.lots;
    if (l.instrument === "FUT") { up += q; down += q; }
    else if (l.instrument === "CE") up += q;
    else down -= q; // a long put gains as S falls: P&L slope dP/dS = −1 below the strike
  }
  return { up, down };
}

export function suggestAdjustments(ctx: AdjustContext): Adjustment[] {
  const s = ctx.strategy;
  const legs = activeLegs(s);
  if (!legs.length) return [];
  const before = snap(s, ctx);
  const out: Adjustment[] = [];
  const push = (kind: AdjustmentKind, title: string, why: string, legsAfter: Leg[]) => {
    const after = snap({ ...s, legs: legsAfter }, ctx);
    out.push({ id: `${kind}-${out.length}`, kind, title, why, legsAfter, before, after });
  };
  const unit = spacingUnit(ctx.chain, 1, ctx.now);
  const nearExp = legs.reduce((a, l) => (expiryKey(l.expiry) < expiryKey(a.expiry) ? l : a)).expiry;
  const nearChain = ctx.chainFor(nearExp) ?? ctx.chain;

  // 1. Cap open-ended risk with wings.
  const { up, down } = tailSlopes(legs);
  if (up < 0) {
    const shortCalls = legs.filter((l) => l.instrument === "CE" && l.side === "SELL");
    const anchor = shortCalls.length ? Math.max(...shortCalls.map((l) => l.strike)) : ctx.spot;
    const k = nearestListed(nearChain, anchor + 2 * unit, "CE");
    if (k !== undefined) {
      const wing = fillLegFromChain({ id: newLegId(), instrument: "CE", side: "BUY", strike: k, expiry: nearChain.expiry, lots: -up, price: 0, iv: 0 }, nearChain, ctx.futures, ctx.now);
      push("cap-upside", `Buy ${-up} lot${-up > 1 ? "s" : ""} of ${k} CE as an upside wing`, "The position loses without limit if the market rallies. A long call above the short strikes turns that into a defined maximum loss, at the cost of some credit.", [...s.legs, wing]);
    }
  }
  if (down > 0) {
    const shortPuts = legs.filter((l) => l.instrument === "PE" && l.side === "SELL");
    const anchor = shortPuts.length ? Math.min(...shortPuts.map((l) => l.strike)) : ctx.spot;
    const k = nearestListed(nearChain, anchor - 2 * unit, "PE");
    if (k !== undefined) {
      const wing = fillLegFromChain({ id: newLegId(), instrument: "PE", side: "BUY", strike: k, expiry: nearChain.expiry, lots: down, price: 0, iv: 0 }, nearChain, ctx.futures, ctx.now);
      push("cap-downside", `Buy ${down} lot${down > 1 ? "s" : ""} of ${k} PE as a downside wing`, "A fall in the market drives losses toward the full strike value. A long put below the short strikes limits the damage of a gap down.", [...s.legs, wing]);
    }
  }

  // 2. Delta hedge with near futures.
  const deltaUnits = before.delta;
  const hedgeLots = Math.round(-deltaUnits / s.lotSize);
  const fut = ctx.futures?.[0];
  if (fut && Math.abs(hedgeLots) >= 1 && Math.abs(deltaUnits) > 0.6 * s.lotSize) {
    const leg = fillLegFromChain({ id: newLegId(), instrument: "FUT", side: hedgeLots > 0 ? "BUY" : "SELL", strike: fut.ltp, expiry: fut.expiry, lots: Math.abs(hedgeLots), price: 0, iv: 0 }, nearChain, ctx.futures, ctx.now);
    push("delta-hedge", `${hedgeLots > 0 ? "Buy" : "Sell"} ${Math.abs(hedgeLots)} lot${Math.abs(hedgeLots) > 1 ? "s" : ""} of ${fut.expiry} futures to neutralise delta`, `Net delta is ${deltaUnits > 0 ? "+" : ""}${Math.round(deltaUnits)} units (about ${(deltaUnits / s.lotSize).toFixed(1)} lots of the underlying), so the P&L now rides mostly on direction. Futures bring it back near zero without changing the option structure.`, [...s.legs, leg]);
  }

  // 3. Roll tested (in-the-money) short options out to ~25 delta.
  for (const l of legs) {
    if (l.instrument === "FUT" || l.side !== "SELL") continue;
    const c = ctx.chainFor(l.expiry);
    const q = c?.rows.find((r) => r.strike === l.strike)?.[l.instrument];
    // Tested = the market has crossed the strike and the leg is now in the money, not merely ATM at entry.
    const itm = l.instrument === "CE" ? ctx.spot > l.strike : ctx.spot < l.strike;
    if (!c || !q || q.delta === undefined || !itm || Math.abs(q.delta) < 0.5) continue;
    let target: number | undefined, bestGap = Infinity;
    for (const r of c.rows) {
      const o = r[l.instrument];
      if (!o || o.delta === undefined || !(o.ltp > 0)) continue;
      const otm = l.instrument === "CE" ? r.strike > ctx.spot : r.strike < ctx.spot;
      const gap = Math.abs(Math.abs(o.delta) - 0.25);
      if (otm && gap < bestGap) { bestGap = gap; target = r.strike; }
    }
    if (target === undefined || target === l.strike) continue;
    const fresh = fillLegFromChain({ id: newLegId(), instrument: l.instrument, side: "SELL", strike: target, expiry: l.expiry, lots: l.lots, price: 0, iv: 0 }, c, ctx.futures, ctx.now);
    push("roll-tested", `Roll the short ${l.strike} ${l.instrument} to ${target} ${l.instrument}`, `The short ${l.strike} ${l.instrument} is being tested (delta ${q.delta.toFixed(2)}). Buying it back and selling the ~25-delta strike re-centres the trade; the loss so far is locked in, not removed.`, [...s.legs, closingLeg(l, ctx), fresh]);
  }

  // 4. Take profit / stop loss on credit trades.
  let credit = 0;
  for (const l of legs) if (l.instrument !== "FUT") credit += -legSign(l) * l.lots * s.lotSize * l.price;
  const mtm = pnlAtTarget(s, ctx.spot, ctx.now, { ...ctx.w, targetDays: 0, ivShift: 0 });
  const tp = ctx.takeProfitPct ?? 50, sl = ctx.stopMultiple ?? 2;
  const closeAll = () => [...s.legs, ...legs.map((l) => closingLeg(l, ctx))];
  if (credit > 0 && typeof before.maxProfit === "number" && before.maxProfit > 0 && mtm >= (tp / 100) * before.maxProfit) {
    push("take-profit", `Close the position: ${Math.round((mtm / before.maxProfit) * 100)}% of max profit is in hand`, `Credit trades usually earn the last part of their premium slowly while carrying the same tail risk. Taking ${tp}% early is a common rule.`, closeAll());
  } else if (credit > 0 && mtm <= -sl * credit) {
    push("stop-loss", `Close the position: the loss has reached ${(-mtm / credit).toFixed(1)}× the credit`, `A stop at ${sl}× the credit received keeps one bad trade from erasing many winners.`, closeAll());
  }
  return out;
}
