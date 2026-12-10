import { describe, expect, it } from "vitest";
import { bsmPrice } from "@/lib/pricing/bsm";
import { yearsToExpiry } from "@/lib/pricing/black76";
import {
  breakevens, computeMetrics, horizonDays, isSingleExpiry, payoffCurve, payoffExtremes, pnlAtExpiry, pnlAtTarget,
  positionGreeks, scenarioGrid,
} from "@/lib/strategy/payoff";
import { estimateMargin, isExpiryDay } from "@/lib/margin/span";
import { orderCharges, strategyCharges } from "@/lib/charges";
import type { Leg, Strategy, WhatIf } from "@/lib/strategy/types";

const NOW = new Date("2026-12-10T05:00:00Z"); // 10:30 IST
const EXP = "29-Dec-2026";
const FAR = "26-Jan-2027";
const W: WhatIf = { targetDays: 0, ivShift: 0, rate: 6.5 };
const SPOT = 26000;
const LOT = 65;

let id = 0;
const leg = (instrument: Leg["instrument"], side: Leg["side"], strike: number, price: number, extra: Partial<Leg> = {}): Leg => ({
  id: `l${id++}`, instrument, side, strike, price, expiry: EXP, lots: 1, iv: 14, ...extra,
});
const strat = (legs: Leg[], carry = 0.065): Strategy => ({ symbol: "NIFTY", lotSize: LOT, legs, carry });

describe("expiry payoff", () => {
  it("long call: unlimited upside, loss capped at premium, BE = K + premium", () => {
    const s = strat([leg("CE", "BUY", 26000, 250)]);
    const e = payoffExtremes(s, SPOT, W, NOW);
    expect(e.maxProfit).toBe("Unlimited");
    expect(e.maxLoss).toBeCloseTo(-250 * LOT, 6);
    expect(breakevens(s, SPOT, W, NOW)).toEqual([26250]);
  });

  it("long put: profit is finite (strike − premium), not unlimited", () => {
    const s = strat([leg("PE", "BUY", 26000, 200)]);
    const e = payoffExtremes(s, SPOT, W, NOW);
    expect(e.maxProfit).not.toBe("Unlimited");
    expect(e.maxProfit as number).toBeCloseTo((26000 - 200) * LOT, -1);
    expect(e.maxLoss).toBeCloseTo(-200 * LOT, 6);
    expect(breakevens(s, SPOT, W, NOW)).toEqual([25800]);
  });

  it("short straddle: max profit = credit, unlimited loss, two breakevens", () => {
    const s = strat([leg("CE", "SELL", 26000, 250), leg("PE", "SELL", 26000, 230)]);
    const e = payoffExtremes(s, SPOT, W, NOW);
    expect(e.maxProfit).toBeCloseTo(480 * LOT, 6);
    expect(e.maxLoss).toBe("Unlimited");
    expect(breakevens(s, SPOT, W, NOW)).toEqual([25520, 26480]);
  });

  it("iron condor: exact max profit, max loss and breakevens", () => {
    const s = strat([
      leg("PE", "BUY", 25300, 30), leg("PE", "SELL", 25500, 55),
      leg("CE", "SELL", 26500, 60), leg("CE", "BUY", 26700, 32),
    ]);
    const credit = 55 - 30 + 60 - 32; // 53
    const e = payoffExtremes(s, SPOT, W, NOW);
    expect(e.maxProfit).toBeCloseTo(credit * LOT, 6);
    expect(e.maxLoss).toBeCloseTo(-(200 - credit) * LOT, 6);
    expect(breakevens(s, SPOT, W, NOW)).toEqual([25500 - credit, 26500 + credit]);
    const m = computeMetrics(s, SPOT, 13, true, W, NOW);
    expect(m.singleExpiry).toBe(true);
    expect(m.rewardRisk).toBeCloseTo(credit / (200 - credit), 6);
    expect(m.netPremium).toBeCloseTo(credit * LOT, 6);
  });

  it("bull call spread: bounded both ways", () => {
    const s = strat([leg("CE", "BUY", 26000, 250), leg("CE", "SELL", 26300, 120)]);
    const e = payoffExtremes(s, SPOT, W, NOW);
    expect(e.maxProfit).toBeCloseTo((300 - 130) * LOT, 6);
    expect(e.maxLoss).toBeCloseTo(-130 * LOT, 6);
  });

  it("short futures: profit capped at entry price, loss unlimited", () => {
    const s = strat([leg("FUT", "SELL", 26100, 26100)]);
    const e = payoffExtremes(s, SPOT, W, NOW);
    expect(e.maxLoss).toBe("Unlimited");
    expect(e.maxProfit as number).toBeCloseTo(26100 * LOT, -2);
  });

  it("ignores disabled and zero-lot legs", () => {
    const a = strat([leg("CE", "BUY", 26000, 250)]);
    const b = strat([leg("CE", "BUY", 26000, 250), leg("PE", "SELL", 25000, 40, { disabled: true }), leg("CE", "SELL", 27000, 10, { lots: 0 })]);
    for (const S of [24000, 26000, 28000]) expect(pnlAtExpiry(b, S, W, NOW)).toBe(pnlAtExpiry(a, S, W, NOW));
  });
});

describe("carry and multi-expiry", () => {
  it("futures bought at fair value show zero P&L now and converge to spot at expiry", () => {
    const T = yearsToExpiry(EXP, NOW);
    const fair = SPOT * Math.exp(0.065 * T);
    const s = strat([leg("FUT", "BUY", fair, fair)]);
    expect(pnlAtTarget(s, SPOT, NOW, W)).toBeCloseTo(0, 6);
    expect(pnlAtExpiry(s, SPOT, W, NOW)).toBeCloseTo((SPOT - fair) * LOT, 6);
    expect(positionGreeks(s, SPOT, W, NOW).delta).toBeCloseTo(LOT * Math.exp(0.065 * T), 6);
  });

  it("calendar: horizon is the near expiry, far leg keeps time value, loss is bounded", () => {
    const s = strat([leg("CE", "SELL", 26000, 250), leg("CE", "BUY", 26000, 480, { expiry: FAR })]);
    expect(isSingleExpiry(s, NOW)).toBe(false);
    expect(horizonDays(s, NOW)).toBeCloseTo(yearsToExpiry(EXP, NOW) * 365, 6);
    const e = payoffExtremes(s, SPOT, W, NOW);
    expect(e.maxProfit).not.toBe("Unlimited");
    expect(e.maxLoss).not.toBe("Unlimited");
    expect(e.maxLoss as number).toBeGreaterThanOrEqual(-230 * LOT - 1); // net debit
    const bes = breakevens(s, SPOT, W, NOW);
    expect(bes.length).toBe(2);
    for (const be of bes) expect(Math.abs(pnlAtExpiry(s, be, W, NOW))).toBeLessThan(1);
  });

  it("payoff curve uses the what-if rate and date consistently with pnlAtExpiry", () => {
    const s = strat([leg("CE", "SELL", 26000, 250), leg("CE", "BUY", 26000, 480, { expiry: FAR })]);
    const curve = payoffCurve(s, SPOT, { ...W, rate: 8 }, NOW, 11);
    for (const p of curve) expect(p.expiry).toBeCloseTo(pnlAtExpiry(s, p.spot, { ...W, rate: 8 }, NOW), 8);
  });
});

describe("probabilities and expectation", () => {
  it("expected value of a fairly priced long call is ≈ premium·(e^{rT} − 1)", () => {
    const T = yearsToExpiry(EXP, NOW);
    const fair = bsmPrice("CE", SPOT, 26000, T, 0.065, 0.065, 0.14);
    const s = strat([leg("CE", "BUY", 26000, fair)]);
    const m = computeMetrics(s, SPOT, 14, true, W, NOW);
    expect(m.expectedValue).toBeCloseTo(LOT * fair * (Math.exp(0.065 * T) - 1), 0);
  });

  it("POP of a long call equals P(S_T > breakeven)", () => {
    const s = strat([leg("CE", "BUY", 26000, 250)]);
    const m = computeMetrics(s, SPOT, 14, true, W, NOW);
    const T = yearsToExpiry(EXP, NOW);
    const sd = 0.14 * Math.sqrt(T), F = SPOT * Math.exp(0.065 * T);
    const z = (Math.log(26250 / F) + 0.5 * sd * sd) / sd;
    const expected = 100 * (1 - 0.5 * (1 + erf(z / Math.SQRT2)));
    expect(m.pop).toBeCloseTo(expected, 3);
  });

  it("short strangle: P(max profit) = P(between strikes) and POP > P(max profit)", () => {
    const s = strat([leg("CE", "SELL", 26800, 60), leg("PE", "SELL", 25200, 55)]);
    const m = computeMetrics(s, SPOT, 14, true, W, NOW);
    expect(m.probMaxProfit).toBeGreaterThan(40);
    expect(m.pop).toBeGreaterThan(m.probMaxProfit);
    expect(m.pop).toBeLessThan(100);
  });

  it("scenario grid row for day 0 matches pnlAtTarget", () => {
    const s = strat([leg("CE", "SELL", 26000, 250), leg("PE", "SELL", 26000, 230)]);
    const g = scenarioGrid(s, [25500, 26000, 26500], [0, 5], W, NOW);
    expect(g[0][1]).toBeCloseTo(pnlAtTarget(s, 26000, NOW, W), 8);
    expect(g[1][1]).toBeGreaterThan(g[0][1]); // theta works for the seller
  });
});

describe("margin estimate", () => {
  it("long options only cost the premium", () => {
    const m = estimateMargin(strat([leg("CE", "BUY", 26000, 250)]), SPOT, 14, true, NOW);
    expect(m.span).toBe(0);
    expect(m.exposure).toBe(0);
    expect(m.total).toBe(250 * LOT);
  });

  it("short straddle lands in the broker-observed range and ELM is 2% per short leg", () => {
    const s = strat([leg("CE", "SELL", 26000, 250), leg("PE", "SELL", 26000, 230)]);
    const m = estimateMargin(s, SPOT, 14, true, NOW);
    expect(m.exposure).toBe(Math.round(2 * 0.02 * SPOT * LOT));
    expect(m.total).toBeGreaterThan(150000);
    expect(m.total).toBeLessThan(400000);
    expect(m.expiryDayElm).toBe(0);
  });

  it("hedging cuts margin well below the unhedged sum", () => {
    const s = strat([
      leg("PE", "BUY", 25300, 30), leg("PE", "SELL", 25500, 55),
      leg("CE", "SELL", 26500, 60), leg("CE", "BUY", 26700, 32),
    ]);
    const m = estimateMargin(s, SPOT, 13, true, NOW);
    expect(m.total).toBeLessThan(m.unhedged * 0.5);
    expect(m.total).toBeGreaterThan(0);
  });

  it("adds 2% ELM on short index options on their expiry day", () => {
    const onExpiry = new Date("2026-12-29T04:00:00Z"); // 09:30 IST on expiry day
    expect(isExpiryDay(EXP, onExpiry)).toBe(true);
    expect(isExpiryDay(EXP, NOW)).toBe(false);
    const s = strat([leg("PE", "SELL", 25800, 20)]);
    const m = estimateMargin(s, SPOT, 14, true, onExpiry);
    expect(m.expiryDayElm).toBe(Math.round(0.02 * SPOT * LOT));
    expect(estimateMargin(s, SPOT, 14, false, onExpiry).expiryDayElm).toBe(0); // stocks: no extra ELM
  });

  it("uses 3% ELM for short index options more than 10% OTM", () => {
    const m = estimateMargin(strat([leg("PE", "SELL", 23000, 2)]), SPOT, 14, true, NOW);
    expect(m.exposure).toBe(Math.round(0.03 * SPOT * LOT));
  });
});

describe("charges", () => {
  it("option sell: STT 0.15% of premium, no stamp duty", () => {
    const c = orderCharges("CE", "SELL", 100, 65);
    expect(c.stt).toBeCloseTo(9.75, 10);
    expect(c.stamp).toBe(0);
    expect(c.exchange).toBeCloseTo(6500 * 0.0003503, 10);
    expect(c.gst).toBeCloseTo((20 + c.exchange + c.sebi) * 0.18, 10);
  });
  it("option buy: stamp duty 0.003%, no STT", () => {
    const c = orderCharges("PE", "BUY", 100, 65);
    expect(c.stt).toBe(0);
    expect(c.stamp).toBeCloseTo(6500 * 0.00003, 10);
  });
  it("futures sell: STT 0.05% of contract value", () => {
    const c = orderCharges("FUT", "SELL", 26000, 65);
    expect(c.stt).toBeCloseTo(26000 * 65 * 0.0005, 6);
    expect(c.sebi).toBeCloseTo((26000 * 65 / 1e7) * 10, 10);
  });
  it("zero-value exits cost nothing (options left to expire worthless)", () => {
    const legs = [leg("CE", "SELL", 26800, 60)];
    const r = strategyCharges(legs, LOT, () => 0);
    expect(r.exit.total).toBe(0);
    expect(r.roundTrip.total).toBeCloseTo(r.entry.total, 10);
  });
});

function erf(x: number) {
  // Abramowitz-Stegun 7.1.26 is not precise enough here; use a series/continued fraction via normCdf identity instead.
  const t = 1 / (1 + 0.5 * Math.abs(x));
  const y = 1 - t * Math.exp(-x * x - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? y : -y;
}
