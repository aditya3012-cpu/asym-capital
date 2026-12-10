import { describe, expect, it } from "vitest";
import { normCdf, normInv, normPdf } from "@/lib/pricing/normal";
import { bsmGreeks, bsmPrice, impliedVolDetailed, probAbove, type OptKind } from "@/lib/pricing/bsm";
import { black76Price, daysToExpiry, expiryDate, formatExpiry, impliedCarry, impliedVol, sortExpiries, yearsToExpiry } from "@/lib/pricing/black76";

describe("normal distribution", () => {
  it("matches reference values to 1e-12", () => {
    expect(normCdf(0)).toBe(0.5);
    expect(normCdf(1.96)).toBeCloseTo(0.9750021048517795, 12);
    expect(normCdf(-1)).toBeCloseTo(0.15865525393145707, 12);
    expect(normCdf(-3)).toBeCloseTo(0.0013498980316301, 13);
    expect(normCdf(-8)).toBeCloseTo(6.22096057427178e-16, 20);
    expect(normCdf(40)).toBe(1);
    expect(normCdf(-40)).toBe(0);
  });
  it("is symmetric", () => {
    for (const x of [0.1, 0.7, 1.3, 2.5, 5, 7.5]) expect(normCdf(x) + normCdf(-x)).toBeCloseTo(1, 14);
  });
  it("inverse round-trips", () => {
    for (const p of [1e-9, 0.001, 0.025, 0.3, 0.5, 0.8, 0.975, 0.999999]) expect(normCdf(normInv(p))).toBeCloseTo(p, 12);
  });
  it("pdf integrates the cdf", () => {
    const h = 1e-5;
    for (const x of [-2, 0, 1.5]) expect((normCdf(x + h) - normCdf(x - h)) / (2 * h)).toBeCloseTo(normPdf(x), 8);
  });
});

describe("generalized Black-Scholes", () => {
  it("matches textbook Black-Scholes values (Hull: S=K=100, T=1, r=5%, σ=20%)", () => {
    expect(bsmPrice("CE", 100, 100, 1, 0.05, 0.05, 0.2)).toBeCloseTo(10.450583572185565, 10);
    expect(bsmPrice("PE", 100, 100, 1, 0.05, 0.05, 0.2)).toBeCloseTo(5.573526022256971, 10);
  });
  it("matches Haug's Black-76 example (F=K=19, T=0.75, r=10%, σ=28%)", () => {
    expect(black76Price("PE", 19, 19, 0.75, 0.1, 0.28)).toBeCloseTo(1.7011, 4);
    expect(black76Price("CE", 19, 19, 0.75, 0.1, 0.28)).toBeCloseTo(1.7011, 4);
  });
  it("satisfies put-call parity for every carry", () => {
    for (const b of [0, 0.065, 0.04, -0.01]) for (const K of [80, 100, 125]) {
      const T = 0.3, r = 0.065, S = 100, v = 0.25;
      const lhs = bsmPrice("CE", S, K, T, r, b, v) - bsmPrice("PE", S, K, T, r, b, v);
      expect(lhs).toBeCloseTo(S * Math.exp((b - r) * T) - K * Math.exp(-r * T), 10);
    }
  });
  it("collapses to discounted intrinsic at expiry and zero vol", () => {
    expect(bsmPrice("CE", 110, 100, 0, 0.065, 0.065, 0.2)).toBe(10);
    expect(bsmPrice("PE", 90, 100, 0, 0.065, 0.065, 0.2)).toBe(10);
    expect(bsmPrice("CE", 90, 100, 0, 0.065, 0.065, 0.2)).toBe(0);
  });

  const cases: [OptKind, number, number, number, number, number, number][] = [
    ["CE", 26000, 26000, 7 / 365, 0.065, 0.065, 0.12],
    ["PE", 26000, 25500, 7 / 365, 0.065, 0.06, 0.15],
    ["CE", 60000, 61500, 30 / 365, 0.065, 0, 0.16],
    ["PE", 1500, 1400, 60 / 365, 0.065, 0.055, 0.3],
    ["CE", 100, 120, 1, 0.05, 0.02, 0.4],
  ];
  it.each(cases)("Greeks match finite differences (%s S=%d K=%d)", (kind, S, K, T, r, b, v) => {
    const g = bsmGreeks(kind, S, K, T, r, b, v);
    const p = (s = S, t = T, rr = r, bb = b, vv = v) => bsmPrice(kind, s, K, t, rr, bb, vv);
    const hs = S * 1e-4, hv = 1e-5, ht = 1e-6;
    const rel = (a: number, e: number, tol: number) => expect(Math.abs(a - e)).toBeLessThan(tol * Math.max(1, Math.abs(e)));
    rel(g.price, p(), 1e-12);
    rel(g.delta, (p(S + hs) - p(S - hs)) / (2 * hs), 1e-6);
    rel(g.gamma, (p(S + hs) - 2 * p() + p(S - hs)) / (hs * hs), 1e-4);
    rel(g.vega, ((p(S, T, r, b, v + hv) - p(S, T, r, b, v - hv)) / (2 * hv)) / 100, 1e-6);
    rel(g.theta, (-(p(S, T + ht) - p(S, T - ht)) / (2 * ht)) / 365, 1e-5);
    // rho: carry moves with r unless the underlying is a future (b = 0)
    const hr = 1e-6;
    const rhoFd = b === 0 ? (p(S, T, r + hr, 0) - p(S, T, r - hr, 0)) / (2 * hr) : (p(S, T, r + hr, b + hr) - p(S, T, r - hr, b - hr)) / (2 * hr);
    rel(g.rho, rhoFd / 100, 1e-5);
    const d = (s: number, vv: number) => bsmGreeks(kind, s, K, T, r, b, vv).delta;
    rel(g.vanna, ((d(S, v + hv) - d(S, v - hv)) / (2 * hv)) / 100, 1e-5);
    const vega = (vv: number) => bsmGreeks(kind, S, K, T, r, b, vv).vega;
    rel(g.volga, ((vega(v + hv) - vega(v - hv)) / (2 * hv)) / 100, 1e-4);
    const dT = (t: number) => bsmGreeks(kind, S, K, t, r, b, v).delta;
    rel(g.charm, (-(dT(T + ht) - dT(T - ht)) / (2 * ht)) / 365, 1e-4);
    const gm = (s: number) => bsmGreeks(kind, s, K, T, r, b, v).gamma;
    rel(g.speed, (gm(S + hs) - gm(S - hs)) / (2 * hs), 1e-4);
  });

  it("probAbove equals N(d2)", () => {
    const S = 100, K = 105, T = 0.5, b = 0.05, v = 0.2;
    const digital = (bsmPrice("CE", S, K - 0.001, T, 0.05, b, v) - bsmPrice("CE", S, K + 0.001, T, 0.05, b, v)) / 0.002;
    expect(probAbove(S, K, T, b, v)).toBeCloseTo(digital * Math.exp(0.05 * T), 5);
  });
});

describe("implied volatility", () => {
  it("round-trips across strikes, maturities and carries", () => {
    for (const T of [1 / 365 / 6, 1 / 365, 7 / 365, 30 / 365, 1]) {
      for (const m of [0.85, 0.95, 1, 1.05, 1.2]) for (const v of [0.08, 0.15, 0.45, 1.2]) for (const kind of ["CE", "PE"] as const) {
        const S = 26000, K = S * m, r = 0.065, b = 0;
        const px = bsmPrice(kind, S, K, T, r, b, v);
        const intrinsic = Math.exp(-r * T) * Math.max(kind === "CE" ? S - K : K - S, 0);
        if (px - intrinsic < 1e-4) continue; // no time value left: IV not identifiable
        const res = impliedVolDetailed(kind, S, K, T, r, b, px);
        expect(res.status).toBe("ok");
        expect(bsmPrice(kind, S, K, T, r, b, res.iv)).toBeCloseTo(px, 6);
      }
    }
  });
  it("rejects prices outside no-arbitrage bounds", () => {
    expect(impliedVolDetailed("CE", 100, 90, 0.1, 0.05, 0, 9).status).toBe("below-intrinsic");
    expect(impliedVolDetailed("CE", 100, 90, 0.1, 0.05, 0, 100).status).toBe("above-max");
    expect(impliedVolDetailed("CE", 100, 90, 0, 0.05, 0, 12).status).toBe("no-time");
    expect(Number.isNaN(impliedVol("PE", 100, 90, 0.1, 0.05, 0))).toBe(true);
  });
});

describe("expiry utilities", () => {
  it("parses NSE formats to 15:30 IST", () => {
    expect(expiryDate("30-Dec-2026").toISOString()).toBe("2026-12-30T10:00:00.000Z");
    expect(expiryDate("30-DEC-2026").toISOString()).toBe("2026-12-30T10:00:00.000Z");
    expect(expiryDate("2026-12-30").toISOString()).toBe("2026-12-30T10:00:00.000Z");
    expect(Number.isNaN(expiryDate("garbage").getTime())).toBe(true);
    expect(Number.isNaN(expiryDate("-Dec-2026").getTime())).toBe(true);
    expect(Number.isNaN(expiryDate("31-Feb-2027").getTime())).toBe(true);
    expect(formatExpiry(new Date(Date.UTC(2027, 0, 5)))).toBe("05-Jan-2027");
  });
  it("measures time to expiry and never goes negative", () => {
    const now = new Date("2026-12-29T10:00:00Z");
    expect(daysToExpiry("30-Dec-2026", now)).toBeCloseTo(1, 10);
    expect(yearsToExpiry("01-Dec-2026", now)).toBe(0);
    expect(yearsToExpiry("garbage", now)).toBe(0);
  });
  it("sorts and de-duplicates expiries chronologically", () => {
    expect(sortExpiries(["27-Jan-2027", "30-Dec-2026", "06-Jan-2027", "30-Dec-2026"])).toEqual(["30-Dec-2026", "06-Jan-2027", "27-Jan-2027"]);
  });
  it("recovers carry from a forward", () => {
    expect(impliedCarry(100, 100 * Math.exp(0.06 * 0.25), 0.25)).toBeCloseTo(0.06, 12);
    expect(impliedCarry(100, 101, 0)).toBe(0);
  });
});
