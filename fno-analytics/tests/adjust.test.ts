import { describe, expect, it } from "vitest";
import { enrichChain } from "@/lib/analytics/enrich";
import { atmStrike } from "@/lib/analytics/oi";
import { refPrice } from "@/lib/analytics/vol";
import { suggestAdjustments, tailSlopes, type AdjustContext } from "@/lib/strategy/adjust";
import { pnlAtExpiry } from "@/lib/strategy/payoff";
import { fillLegFromChain, newLegId } from "@/lib/strategy/templates";
import type { Leg, Strategy } from "@/lib/strategy/types";
import { sampleChain, sampleExpiries, sampleFutures } from "@/server/sample/generate";

const NOW = new Date("2026-12-10T05:30:00Z");
const R = 0.065;
const exp = sampleExpiries("NIFTY", NOW)[0];
const chain = enrichChain(sampleChain("NIFTY", exp, NOW), NOW, R);
const futures = sampleFutures("NIFTY", NOW).contracts;
const atm = atmStrike(chain.rows, refPrice(chain));
const W = { targetDays: 0, ivShift: 0, rate: R * 100 };

const leg = (instrument: Leg["instrument"], side: Leg["side"], strike: number, lots = 1): Leg =>
  fillLegFromChain({ id: newLegId(), instrument, side, strike, expiry: instrument === "FUT" ? futures[0].expiry : exp, lots, price: 0, iv: 0 }, chain, futures, NOW);

const ctx = (legs: Leg[], over: Partial<AdjustContext> = {}): AdjustContext => ({
  strategy: { symbol: "NIFTY", lotSize: chain.lotSize, legs, carry: chain.carry } as Strategy,
  spot: chain.spot, now: NOW, w: W, isIndex: true, chain, futures,
  chainFor: (e) => (e === chain.expiry ? chain : undefined), ...over,
});

describe("strategy adjustments", () => {
  it("tail slopes: short call is −1 up, short put +1 down, long futures +1 both", () => {
    expect(tailSlopes([leg("CE", "SELL", atm)])).toEqual({ up: -1, down: 0 });
    expect(tailSlopes([leg("PE", "SELL", atm)])).toEqual({ up: 0, down: 1 });
    expect(tailSlopes([leg("FUT", "BUY", 0)])).toEqual({ up: 1, down: 1 });
  });

  it("a short strangle gets both wings, and each wing defines that side's risk", () => {
    const legs = [leg("CE", "SELL", atm + 300), leg("PE", "SELL", atm - 300)];
    const s = suggestAdjustments(ctx(legs));
    const upW = s.find((a) => a.kind === "cap-upside")!;
    const dnW = s.find((a) => a.kind === "cap-downside")!;
    expect(upW.before.maxLoss).toBe("Unlimited");
    const wingC = upW.legsAfter[upW.legsAfter.length - 1];
    expect(wingC.instrument).toBe("CE");
    expect(wingC.side).toBe("BUY");
    expect(wingC.strike).toBeGreaterThan(atm + 300);
    expect(tailSlopes(upW.legsAfter).up).toBe(0);
    expect(tailSlopes(dnW.legsAfter).down).toBe(0);
    const both = { symbol: "NIFTY", lotSize: chain.lotSize, legs: [...legs, wingC, dnW.legsAfter[dnW.legsAfter.length - 1]] } as Strategy;
    // with both wings, loss far away is bounded on both sides
    const far = [chain.spot * 0.7, chain.spot * 1.3].map((S) => pnlAtExpiry(both, S, W, NOW));
    expect(Math.abs(far[0] - pnlAtExpiry(both, chain.spot * 0.6, W, NOW))).toBeLessThan(1e-6);
    expect(Math.abs(far[1] - pnlAtExpiry(both, chain.spot * 1.5, W, NOW))).toBeLessThan(1e-6);
  });

  it("delta hedge: futures sized to bring delta near zero", () => {
    const legs = [leg("CE", "BUY", atm - 400, 3)];
    const a = suggestAdjustments(ctx(legs)).find((x) => x.kind === "delta-hedge")!;
    expect(a).toBeDefined();
    const f = a.legsAfter[a.legsAfter.length - 1];
    expect(f.instrument).toBe("FUT");
    expect(f.side).toBe("SELL");
    expect(Math.abs(a.after.delta)).toBeLessThan(Math.abs(a.before.delta));
    expect(Math.abs(a.after.delta)).toBeLessThanOrEqual(0.5 * chain.lotSize + 1);
  });

  it("no hedge suggestion when delta is already small or futures are unknown", () => {
    const legs = [leg("CE", "SELL", atm), leg("PE", "SELL", atm)];
    expect(suggestAdjustments(ctx(legs)).some((x) => x.kind === "delta-hedge")).toBe(false);
    const legs2 = [leg("CE", "BUY", atm - 400, 3)];
    expect(suggestAdjustments(ctx(legs2, { futures: undefined })).some((x) => x.kind === "delta-hedge")).toBe(false);
  });

  it("does not call a freshly sold ATM straddle tested", () => {
    const k = Math.round(chain.spot / 50) * 50;
    const a = suggestAdjustments(ctx([leg("CE", "SELL", k), leg("PE", "SELL", k)]));
    expect(a.some((x) => x.kind === "roll-tested")).toBe(false);
  });

  it("rolls a tested short call to an OTM ~25-delta strike and keeps the realised P&L via a closing leg", () => {
    const tested = leg("CE", "SELL", atm - 200);
    const a = suggestAdjustments(ctx([tested])).find((x) => x.kind === "roll-tested")!;
    expect(a).toBeDefined();
    const [, close, fresh] = a.legsAfter;
    expect(close.strike).toBe(tested.strike);
    expect(close.side).toBe("BUY");
    expect(fresh.side).toBe("SELL");
    expect(fresh.strike).toBeGreaterThan(chain.spot);
    const q = chain.rows.find((r) => r.strike === fresh.strike)!.CE!;
    expect(Math.abs(q.delta!)).toBeGreaterThan(0.15);
    expect(Math.abs(q.delta!)).toBeLessThan(0.35);
    // original + closing leg together pay a constant amount whatever the settlement
    const pair = { symbol: "NIFTY", lotSize: chain.lotSize, legs: [tested, close] } as Strategy;
    expect(pnlAtExpiry(pair, chain.spot * 0.9, W, NOW)).toBeCloseTo(pnlAtExpiry(pair, chain.spot * 1.1, W, NOW), 6);
  });

  it("take profit fires on a credit trade that has kept most of its premium", () => {
    const legs = [leg("CE", "SELL", atm + 300), leg("PE", "SELL", atm - 300)];
    // Pretend the position was opened at three times today's prices.
    const rich = legs.map((l) => ({ ...l, price: l.price * 3 }));
    const s = suggestAdjustments(ctx(rich));
    const tp = s.find((x) => x.kind === "take-profit")!;
    expect(tp).toBeDefined();
    expect(tp.after.maxLoss).not.toBe("Unlimited");
    expect(s.some((x) => x.kind === "stop-loss")).toBe(false);
  });

  it("stop loss fires when the loss reaches twice the credit", () => {
    const legs = [leg("CE", "SELL", atm + 300), leg("PE", "SELL", atm - 300)];
    const cheap = legs.map((l) => ({ ...l, price: l.price / 4 }));
    expect(suggestAdjustments(ctx(cheap)).some((x) => x.kind === "stop-loss")).toBe(true);
  });

  it("nothing to suggest for an empty or fully defined, flat position", () => {
    expect(suggestAdjustments(ctx([]))).toEqual([]);
    const condor = [leg("PE", "BUY", atm - 500), leg("PE", "SELL", atm - 300), leg("CE", "SELL", atm + 300), leg("CE", "BUY", atm + 500)];
    expect(suggestAdjustments(ctx(condor)).filter((x) => x.kind.startsWith("cap"))).toEqual([]);
  });
});
