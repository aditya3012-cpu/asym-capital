import { describe, expect, it } from "vitest";
import { black76Price, yearsToExpiry } from "@/lib/pricing/black76";
import { enrichChain } from "@/lib/analytics/enrich";
import { impliedForward, quotePrice } from "@/lib/analytics/forward";
import { atmIV, atmStraddle, cleanSmile, ivAtDelta, ivRankPercentile, refPrice, skewMetrics, smileCdf } from "@/lib/analytics/vol";
import { classifyBuildup, maxPain, oiChangeLeaders, pcr } from "@/lib/analytics/oi";
import { deltaAdjustedOi, gammaFlip, gexProfile } from "@/lib/analytics/gex";
import { computeMetrics, lognormalCdf } from "@/lib/strategy/payoff";
import { instantiateTemplate, strikeStep, TEMPLATES } from "@/lib/strategy/templates";
import { optimize } from "@/lib/strategy/optimizer";
import { futuresExpiries, sampleChain, sampleExpiries, sampleFutures } from "@/server/sample/generate";
import { generateExpiries } from "@/server/contracts";
import type { Chain, ChainRow, OptionQuote } from "@/lib/types";

const NOW = new Date("2026-12-10T05:00:00Z");
const EXP = "29-Dec-2026";
const R = 0.065;

function quote(type: "CE" | "PE", strike: number, ltp: number, extra: Partial<OptionQuote> = {}): OptionQuote {
  return { strike, type, expiry: EXP, ltp, change: 0, pctChange: 0, iv: 0, oi: 1000, oiChange: 0, volume: 100, bid: 0, ask: 0, ...extra };
}

/** Flat-vol synthetic chain priced exactly with Black-76 on forward F. */
function flatChain(F: number, sigma: number, spot = F * 0.995): Chain {
  const T = yearsToExpiry(EXP, NOW);
  const rows: ChainRow[] = [];
  for (let K = Math.round(F * 0.85 / 50) * 50; K <= F * 1.15; K += 50) {
    rows.push({
      strike: K,
      CE: quote("CE", K, black76Price("CE", F, K, T, R, sigma)),
      PE: quote("PE", K, black76Price("PE", F, K, T, R, sigma)),
    });
  }
  return {
    symbol: "NIFTY", isIndex: true, expiry: EXP, expiries: [EXP], spot, lotSize: 65, asOf: NOW.toISOString(), source: "sample", rows,
    totals: { ceOI: 0, peOI: 0, ceOIChange: 0, peOIChange: 0, ceVolume: 0, peVolume: 0 },
  };
}

describe("forward and IV from a chain", () => {
  it("put-call parity recovers the forward", () => {
    const F = 26150, c = flatChain(F, 0.13);
    const res = impliedForward(c.rows, c.spot, yearsToExpiry(EXP, NOW), R);
    expect(res?.forward).toBeCloseTo(F, 6);
  });

  it("parity is robust to one stale print", () => {
    const F = 26150, c = flatChain(F, 0.13);
    const row = c.rows.find((r) => r.strike === 26150)!;
    row.CE!.ltp *= 3; // stale / fat-finger
    const res = impliedForward(c.rows, c.spot, yearsToExpiry(EXP, NOW), R);
    expect(Math.abs(res!.forward - F)).toBeLessThan(0.5);
  });

  it("uses the mid when the book is tight, LTP otherwise", () => {
    expect(quotePrice(quote("CE", 1, 10, { bid: 9.9, ask: 10.3 }))).toBeCloseTo(10.1, 10);
    expect(quotePrice(quote("CE", 1, 10, { bid: 5, ask: 15 }))).toBe(10);
    expect(Number.isNaN(quotePrice(quote("CE", 1, 0)))).toBe(true);
  });

  it("enrichment solves the flat vol back on every strike and reports the forward source", () => {
    const c = enrichChain(flatChain(26150, 0.13), NOW, R);
    expect(c.forwardSource).toBe("parity");
    expect(c.forward).toBeCloseTo(26150, 1);
    for (const row of c.rows) for (const q of [row.CE!, row.PE!]) {
      if (q.ltp < 0.05) continue;
      expect(q.ivCalc).toBeCloseTo(13, 1);
    }
    expect(atmIV(c)).toBeCloseTo(13, 1);
    // spot Greeks: call delta − put delta = e^{(b−r)T} at every strike
    const T = yearsToExpiry(EXP, NOW);
    const row = c.rows.find((r) => r.strike === 26150)!;
    expect(row.CE!.delta! - row.PE!.delta!).toBeCloseTo(Math.exp((c.carry! - R) * T), 3);
  });

  it("prefers a same-expiry futures price for the forward", () => {
    const c = flatChain(26150, 0.13);
    const e = enrichChain({ ...c, futures: 26160 }, NOW, R);
    expect(e.forwardSource).toBe("futures");
    expect(e.forward).toBe(26160);
  });
});

describe("smile, skew and distribution", () => {
  it("flat smile: 25Δ skew ≈ 0, fly ≈ 0", () => {
    const c = enrichChain(flatChain(26150, 0.13), NOW, R);
    const m = skewMetrics(c);
    expect(m.skew25!).toBeCloseTo(0, 1);
    expect(m.fly25!).toBeCloseTo(0, 1);
    expect(ivAtDelta(c.rows, 0.5)).toBeCloseTo(13, 1);
  });

  it("ATM straddle ≈ expected absolute move; 1σ ≈ 1.25 × straddle", () => {
    const c = enrichChain(flatChain(26150, 0.13), NOW, R);
    const st = atmStraddle(c)!;
    const T = yearsToExpiry(EXP, NOW);
    expect(st.price / (26150 * 0.13 * Math.sqrt(T))).toBeCloseTo(Math.sqrt(2 / Math.PI), 1);
    expect(st.oneSigma / st.price).toBeCloseTo(Math.sqrt(Math.PI / 2), 10);
  });

  it("smile-implied CDF of a flat smile matches the lognormal", () => {
    const F = 26150, T = yearsToExpiry(EXP, NOW);
    const c = enrichChain(flatChain(F, 0.13), NOW, R);
    const cdf = smileCdf(cleanSmile(c.rows, F), F, T, R)!;
    const ln = lognormalCdf(F, 0.13, T);
    for (const x of [24500, 25500, 26150, 26800, 27500]) expect(cdf(x)).toBeCloseTo(ln(x), 2);
  });

  it("cleanSmile drops an isolated IV spike", () => {
    const c = enrichChain(flatChain(26150, 0.13), NOW, R);
    const row = c.rows.find((r) => r.strike === 25500)!;
    row.PE!.ivCalc = 45;
    const smile = cleanSmile(c.rows, 26150);
    expect(smile.find((p) => p.strike === 25500)).toBeUndefined();
  });

  it("IV rank and percentile", () => {
    const r = ivRankPercentile(15, [10, 12, 14, 16, 20]);
    expect(r.rank).toBeCloseTo(50, 10);
    expect(r.percentile).toBeCloseTo(60, 10);
    expect(Number.isNaN(ivRankPercentile(15, []).rank)).toBe(true);
  });
});

describe("open interest", () => {
  it("classifies the four buildup quadrants with thresholds", () => {
    expect(classifyBuildup(1, 5)).toBe("Long Buildup");
    expect(classifyBuildup(-1, 5)).toBe("Short Buildup");
    expect(classifyBuildup(1, -5)).toBe("Short Covering");
    expect(classifyBuildup(-1, -5)).toBe("Long Unwinding");
    expect(classifyBuildup(0.05, 5)).toBe("Neutral");
    expect(classifyBuildup(NaN, 5)).toBe("Neutral");
  });

  it("max pain is the strike minimising buyers' payout", () => {
    const rows: ChainRow[] = [100, 110, 120].map((k) => ({ strike: k, CE: quote("CE", k, 1, { oi: k === 120 ? 1000 : 10 }), PE: quote("PE", k, 1, { oi: k === 100 ? 1000 : 10 }) }));
    expect(maxPain(rows).strike).toBe(110);
  });

  it("PCR and change leaders (unwound lists contain only negative changes)", () => {
    const rows: ChainRow[] = [100, 110].map((k) => ({ strike: k, CE: quote("CE", k, 1, { oiChange: 50 }), PE: quote("PE", k, 1, { oiChange: k === 100 ? -20 : 30 }) }));
    const l = oiChangeLeaders(rows);
    expect(l.ceUnwound).toEqual([]);
    expect(l.peUnwound.map((x) => x.strike)).toEqual([100]);
    const c = { totals: { ceOI: 100, peOI: 130, ceOIChange: 10, peOIChange: 20, ceVolume: 50, peVolume: 25 } } as Chain;
    expect(pcr(c)).toEqual({ oi: 1.3, vol: 0.5, change: 2 });
  });

  it("GEX: call-heavy OI is positive gamma, put-heavy is negative, flip lies between", () => {
    const c = enrichChain(flatChain(26150, 0.13, 26100), NOW, R);
    for (const row of c.rows) {
      row.CE!.oi = row.strike >= 26300 ? 50000 : 1000;
      row.PE!.oi = row.strike <= 25800 ? 50000 : 1000;
    }
    const g = gexProfile(c, NOW, R);
    expect(g.byStrike.find((x) => x.strike === 26500)!.net).toBeGreaterThan(0);
    expect(g.byStrike.find((x) => x.strike === 25600)!.net).toBeLessThan(0);
    const flip = gammaFlip(c, NOW, R);
    expect(flip).not.toBeNull();
    expect(flip!).toBeGreaterThan(25600);
    expect(flip!).toBeLessThan(26600);
    const d = deltaAdjustedOi(c);
    expect(d.calls).toBeGreaterThan(0);
    expect(d.puts).toBeLessThan(0);
  });

  it("max pain scales with lot size but the strike does not move", () => {
    const rows: ChainRow[] = [100, 110, 120].map((k) => ({ strike: k, CE: quote("CE", k, 1, { oi: k === 120 ? 500 : 100 }), PE: quote("PE", k, 1, { oi: k === 100 ? 500 : 100 }) }));
    const one = maxPain(rows);
    const lots = maxPain(rows, 65);
    expect(lots.strike).toBe(one.strike);
    expect(lots.pain).toBeCloseTo(one.pain * 65, 6);
  });
});

describe("sample data", () => {
  it("sample option OI is in contracts, so NIFTY GEX lands in a realistic range", () => {
    const c = enrichChain(sampleChain("NIFTY", undefined, NOW), NOW, R);
    const peak = Math.max(...c.rows.map((r) => Math.max(r.CE?.oi ?? 0, r.PE?.oi ?? 0)));
    expect(peak).toBeGreaterThan(5_000);
    expect(peak).toBeLessThan(500_000); // contracts, not units
    const g = gexProfile(c, NOW, R);
    expect(Math.abs(g.total)).toBeLessThan(1e12); // under ₹1 lakh crore per 1% move
  });
  it("NIFTY weeklies are Tuesdays; monthlies are the last Tuesday", () => {
    for (const e of generateExpiries("NIFTY", NOW, 6)) expect(new Date(Date.parse(e + " UTC")).getUTCDay()).toBe(2);
    const m = generateExpiries("BANKNIFTY", NOW, 3);
    expect(m[0]).toBe("29-Dec-2026");
    for (const e of m) {
      const d = new Date(Date.parse(e + " UTC"));
      expect(d.getUTCDay()).toBe(2);
      expect(new Date(d.getTime() + 7 * 86400000).getUTCMonth()).not.toBe(d.getUTCMonth());
    }
  });

  it("weekly chains carry no futures price; monthly chains do, consistent with the ladder", () => {
    const exps = sampleExpiries("NIFTY", NOW);
    const monthly = futuresExpiries("NIFTY", NOW);
    const weekly = exps.find((e) => !monthly.includes(e))!;
    expect(sampleChain("NIFTY", weekly, NOW).futures).toBeUndefined();
    const mChain = sampleChain("NIFTY", monthly[0], NOW);
    const ladder = sampleFutures("NIFTY", NOW);
    expect(mChain.futures).toBeDefined();
    expect(Math.abs(mChain.futures! - ladder.contracts[0].ltp) / ladder.contracts[0].ltp).toBeLessThan(0.002);
  });

  it("enriched sample chain: parity forward agrees with the generator and IVs are sane", () => {
    const exps = sampleExpiries("NIFTY", NOW);
    const c = enrichChain(sampleChain("NIFTY", exps[1], NOW), NOW, R);
    expect(c.forwardSource).toBe("parity");
    const T = yearsToExpiry(exps[1], NOW);
    expect(c.forward! / (c.spot * Math.exp(0.053 * T))).toBeCloseTo(1, 3);
    const iv = atmIV(c);
    expect(iv).toBeGreaterThan(8);
    expect(iv).toBeLessThan(25);
    expect(skewMetrics(c).skew25!).toBeGreaterThan(0); // puts richer
    expect(strikeStep(c)).toBe(50);
  });
});

describe("templates and optimizer", () => {
  const exps = sampleExpiries("NIFTY", NOW);
  const chain = enrichChain(sampleChain("NIFTY", exps[0], NOW), NOW, R);
  const futures = sampleFutures("NIFTY", NOW).contracts;

  it("every template builds priced legs on listed strikes", () => {
    const strikes = new Set(chain.rows.map((r) => r.strike));
    for (const t of TEMPLATES) {
      const legs = instantiateTemplate(t, { chain, futures, nextExpiry: exps[1], now: NOW });
      expect(legs.length, t.id).toBeGreaterThan(0);
      for (const l of legs) {
        expect(l.price, `${t.id} price`).toBeGreaterThan(0);
        if (l.instrument !== "FUT") expect(strikes.has(l.strike), `${t.id} strike ${l.strike}`).toBe(true);
        else expect(l.expiry).toBe(futures[0].expiry);
      }
    }
  });

  it("smile-implied EV of an iron condor at market prices is near zero; flat-vol EV is biased by the skew", () => {
    const ic = TEMPLATES.find((t) => t.id === "iron-condor")!;
    const legs = instantiateTemplate(ic, { chain, futures, now: NOW });
    const strat = { name: "ic", symbol: "NIFTY", lotSize: chain.lotSize, legs, carry: chain.carry };
    const F = refPrice(chain);
    const T = yearsToExpiry(chain.expiry, NOW);
    const cdf = smileCdf(cleanSmile(chain.rows, F), F, T, R)!;
    const W = { targetDays: 0, ivShift: 0, rate: R * 100 };
    const m = computeMetrics(strat, chain.spot, atmIV(chain), true, W, NOW, { smileCdf: cdf });
    const maxLoss = -(m.maxLoss as number);
    expect(m.expectedValueSmile).not.toBeNull();
    expect(Math.abs(m.expectedValueSmile!)).toBeLessThan(0.05 * maxLoss);
    expect(Math.abs(m.expectedValueSmile!)).toBeLessThan(Math.abs(m.expectedValue));
  });

  it("calendar templates are skipped without a second expiry", () => {
    const cal = TEMPLATES.find((t) => t.id === "calendar-call")!;
    expect(instantiateTemplate(cal, { chain, now: NOW })).toEqual([]);
  });

  it("optimizer honours view, risk filters and loss budget, and ranks by score", () => {
    const atm = atmIV(chain);
    const base = { targetPrice: chain.spot * 1.01, targetDays: 2, atmIv: atm };
    const W = { targetDays: 0, ivShift: 0, rate: 6.5 };
    const t0 = Date.now();
    const res = optimize({ chain, futures, nextExpiry: exps[1] }, { ...base, view: "Bullish" }, W, NOW);
    const ms = Date.now() - t0;
    expect(res.length).toBeGreaterThan(5);
    expect(ms).toBeLessThan(4000);
    for (let i = 1; i < res.length; i++) expect(res[i - 1].score).toBeGreaterThanOrEqual(res[i].score);
    const viewIds = new Set(TEMPLATES.filter((t) => t.view === "Bullish").map((t) => t.id));
    for (const r of res) expect(viewIds.has(r.templateId)).toBe(true);
    const defined = optimize({ chain, futures }, { ...base, view: "Neutral", definedRiskOnly: true, maxLossBudget: 20000 }, W, NOW);
    expect(defined.length).toBeGreaterThan(0);
    for (const r of defined) {
      expect(r.maxLoss).not.toBe("Unlimited");
      expect(-(r.maxLoss as number)).toBeLessThanOrEqual(20000);
    }
    const byPop = optimize({ chain, futures }, { ...base, view: "Neutral", objective: "pop" }, W, NOW);
    for (let i = 1; i < byPop.length; i++) expect(byPop[i - 1].pop).toBeGreaterThanOrEqual(byPop[i].pop - 1e-9);
  });
});
