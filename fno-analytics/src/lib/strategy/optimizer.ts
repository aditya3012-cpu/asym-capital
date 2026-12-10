import { computeMetrics, pnlAtExpiry, pnlAtTarget } from "./payoff";
import { describeLegs, instantiateTemplate, TEMPLATES, type MarketCtx, type View } from "./templates";
import type { Strategy, WhatIf } from "./types";

export type Objective = "balanced" | "pop" | "target" | "ev";

export interface OptimizerOptions {
  view: View | "Any";
  targetPrice: number;
  targetDays: number;
  atmIv: number;
  objective?: Objective;
  /** Skip candidates whose max loss exceeds this (rupees, positive). */
  maxLossBudget?: number;
  /** Skip structures with unlimited loss. */
  definedRiskOnly?: boolean;
  smileCdf?: (x: number) => number;
}

export interface OptimizerResult {
  key: string;
  templateId: string;
  name: string;
  width: number; // spacing multiplier used
  strategy: Strategy;
  pop: number;
  /** Smile-implied expected expiry P&L when a smile CDF is supplied, else the flat-vol lognormal one. */
  expectedValue: number;
  rewardRisk: number | null;
  maxProfit: number | "Unlimited";
  maxLoss: number | "Unlimited";
  pnlAtTargetPrice: number; // on target date at target price
  pnlAtTargetExpiry: number;
  margin: number;
  score: number;
}

const WIDTHS = [0.5, 1, 1.5, 2];

/**
 * Rank candidate structures for a stated view and target. Every template is built at four strike
 * widths (½×, 1×, 1.5×, 2× the spacing unit), de-duplicated, then scored:
 *   balanced: 0.35·POP + 0.25·min(R:R,3)/3 + 0.25·P&L at target (normalised) + 0.15·EV/margin (normalised)
 *   pop:      probability of profit
 *   target:   P&L at the target price on the target date
 *   ev:       expected P&L at expiry per rupee of margin
 */
export function optimize(ctx: MarketCtx, opts: OptimizerOptions, w: WhatIf, now = new Date()): OptimizerResult[] {
  const { chain } = ctx;
  const objective = opts.objective ?? "balanced";
  const candidates = TEMPLATES.filter((t) => opts.view === "Any" || t.view === opts.view);
  const seen = new Set<string>();
  const results: OptimizerResult[] = [];
  const wt: WhatIf = { ...w, targetDays: opts.targetDays };
  for (const t of candidates) {
    for (const width of WIDTHS) {
      const legs = instantiateTemplate(t, { ...ctx, now }, width);
      if (!legs.length || legs.some((l) => l.instrument !== "FUT" && !(l.price > 0))) continue;
      const sig = t.id + ":" + legs.map((l) => `${l.side}${l.lots}${l.instrument}${l.strike}${l.expiry}`).join("|");
      if (seen.has(sig)) continue;
      seen.add(sig);
      const s: Strategy = { symbol: chain.symbol, lotSize: chain.lotSize, legs, name: t.name, carry: chain.carry };
      const m = computeMetrics(s, chain.spot, opts.atmIv, chain.isIndex, wt, now, { smileCdf: opts.smileCdf });
      if (opts.definedRiskOnly && m.maxLoss === "Unlimited") continue;
      if (opts.maxLossBudget && opts.maxLossBudget > 0 && (m.maxLoss === "Unlimited" || -m.maxLoss > opts.maxLossBudget)) continue;
      results.push({
        key: sig,
        templateId: t.id,
        name: t.name,
        width,
        strategy: s,
        pop: m.pop,
        expectedValue: m.expectedValueSmile ?? m.expectedValue,
        rewardRisk: m.rewardRisk,
        maxProfit: m.maxProfit,
        maxLoss: m.maxLoss,
        pnlAtTargetPrice: pnlAtTarget(s, opts.targetPrice, now, wt),
        pnlAtTargetExpiry: pnlAtExpiry(s, opts.targetPrice, wt, now),
        margin: m.margin.total,
        score: 0,
      });
    }
  }
  const maxAbs = Math.max(1, ...results.map((r) => Math.abs(r.pnlAtTargetPrice)));
  const evRoms = results.map((r) => (r.margin > 0 ? r.expectedValue / r.margin : 0));
  const maxEv = Math.max(1e-9, ...evRoms.map(Math.abs));
  results.forEach((r, i) => {
    const rr = r.rewardRisk === null ? (r.maxProfit === "Unlimited" ? 1 : 0) : Math.min(r.rewardRisk, 3) / 3;
    const pnlN = (r.pnlAtTargetPrice / maxAbs + 1) / 2;
    const evN = (evRoms[i] / maxEv + 1) / 2;
    r.score =
      objective === "pop" ? r.pop / 100
      : objective === "target" ? pnlN
      : objective === "ev" ? evN
      : 0.35 * (r.pop / 100) + 0.25 * rr + 0.25 * pnlN + 0.15 * evN;
  });
  return results.sort((a, b) => b.score - a.score);
}

export { describeLegs };
