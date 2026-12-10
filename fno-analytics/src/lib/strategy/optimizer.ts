import type { Chain } from "../types";
import { computeMetrics, pnlAtExpiry, pnlAtTarget } from "./payoff";
import { instantiateTemplate, TEMPLATES, type View } from "./templates";
import type { Strategy, WhatIf } from "./types";

export interface OptimizerResult {
  templateId: string;
  name: string;
  strategy: Strategy;
  pop: number;
  rewardRisk: number | null;
  maxProfit: number | "Unlimited";
  maxLoss: number | "Unlimited";
  pnlAtTargetPrice: number; // on target date at target price
  pnlAtTargetExpiry: number;
  margin: number;
  score: number;
}

/**
 * Rank templates for a stated view, target price and target date.
 * Score = 0.4·POP(0-1) + 0.3·min(R:R,3)/3 + 0.3·normalised P&L at target.
 */
export function optimize(chain: Chain, view: View | "Any", targetPrice: number, targetDays: number, atmIv: number, w: WhatIf, nextExpiry?: string): OptimizerResult[] {
  const candidates = TEMPLATES.filter((t) => view === "Any" || t.view === view || (view === "Neutral" && t.view === "Neutral"));
  const now = new Date();
  const results: OptimizerResult[] = [];
  for (const t of candidates) {
    const legs = instantiateTemplate(t, chain, nextExpiry);
    if (legs.some((l) => l.instrument !== "FUT" && l.price <= 0)) continue;
    const s: Strategy = { symbol: chain.symbol, lotSize: chain.lotSize, legs, name: t.name };
    const m = computeMetrics(s, chain.spot, atmIv, chain.isIndex, { ...w, targetDays }, now);
    const pt = pnlAtTarget(s, targetPrice, now, { ...w, targetDays });
    const pe = pnlAtExpiry(s, targetPrice);
    results.push({
      templateId: t.id,
      name: t.name,
      strategy: s,
      pop: m.pop,
      rewardRisk: m.rewardRisk,
      maxProfit: m.maxProfit,
      maxLoss: m.maxLoss,
      pnlAtTargetPrice: pt,
      pnlAtTargetExpiry: pe,
      margin: m.margin.total,
      score: 0,
    });
  }
  const maxAbs = Math.max(1, ...results.map((r) => Math.abs(r.pnlAtTargetPrice)));
  for (const r of results) {
    const rr = r.rewardRisk === null ? 1 : Math.min(r.rewardRisk, 3) / 3;
    const pnlN = (r.pnlAtTargetPrice / maxAbs + 1) / 2;
    r.score = 0.4 * (r.pop / 100) + 0.3 * rr + 0.3 * pnlN;
  }
  return results.sort((a, b) => b.score - a.score);
}
