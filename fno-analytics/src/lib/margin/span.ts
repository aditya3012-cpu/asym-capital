// SPAN-style initial margin + exposure (ELM) estimate for an F&O position.
//
// This is an estimate, not NSE Clearing's SPAN. It reproduces the method (scenario repricing,
// short-option minimum, exposure margin) and is calibrated so common structures land near
// published broker numbers. Brokers typically differ by about ±15% and add their own buffers.
//
// Rules applied (NSE Clearing margin methodology, checked Dec 2026):
//  - 16 scenarios: price moves of 0, ±1/3, ±2/3, ±3/3 of the price scan range, each with vol up
//    and vol down, plus two extreme moves (±2× scan) at 35% weight. Worst loss = SPAN risk.
//  - Short-option minimum charge on *net* short options.
//  - Exposure margin (ELM): index 2% of notional; short index options more than 10% OTM 3%;
//    stocks 3.5% (5.25% deep OTM). No ELM on long options.
//  - Expiry day: an additional 2% ELM on short index options that expire that day.
//  - Long options: premium is paid upfront; no SPAN/ELM.

import { bsmPrice } from "../pricing/bsm";
import { daysToExpiry, expiryDate, yearsToExpiry } from "../pricing/black76";
import type { Leg, MarginEstimate, Strategy } from "../strategy/types";

export const MARGIN_PARAMS = {
  index: {
    minScan: 0.05, // calibrated price-scan floor (broker-observed NIFTY/BANKNIFTY option margins)
    somc: 0.03, // short option minimum charge, % of notional
    futFloor: 0.085, // observed futures SPAN floor
    elm: 0.02,
    elmDeepOtm: 0.03,
    expiryDayElm: 0.02,
  },
  stock: {
    minScan: 0.1,
    somc: 0.075,
    futFloor: 0.15,
    elm: 0.035,
    elmDeepOtm: 0.0525,
    expiryDayElm: 0,
  },
  sigmaMultiple: 3.5, // scan ≥ 3.5 × one-day σ × √2 (two-day liquidation horizon)
  volScanMin: 0.04,
  volScanFraction: 0.25,
  extremeWeight: 0.35,
  deepOtmThreshold: 0.1, // > 10% out of the money
  hedgedElmFactor: 0.5, // calibration: short options covered by a long of the same type
};

const side = (l: Leg) => (l.side === "BUY" ? 1 : -1);

/** True when `expiry` falls on the same IST calendar day as `now`. */
export function isExpiryDay(expiry: string, now = new Date()): boolean {
  const e = expiryDate(expiry);
  const ist = (d: Date) => new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  return isFinite(e.getTime()) && ist(e) === ist(now) && daysToExpiry(expiry, now) > 0;
}

export function estimateMargin(s: Strategy, spot: number, ivPct: number, isIndex: boolean, now = new Date(), ratePct = 6.5, carry?: number): MarginEstimate {
  const legs = s.legs.filter((l) => !l.disabled && l.lots > 0);
  const empty: MarginEstimate = { span: 0, exposure: 0, expiryDayElm: 0, premium: 0, total: 0, unhedged: 0, note: "No legs" };
  if (!legs.length || !(spot > 0)) return empty;
  const P = isIndex ? MARGIN_PARAMS.index : MARGIN_PARAMS.stock;
  const sigma = Math.max(ivPct / 100, 0.08);
  const oneDay = sigma / Math.sqrt(252);
  const scan = Math.max(P.minScan, MARGIN_PARAMS.sigmaMultiple * oneDay * Math.SQRT2);
  const volScan = Math.max(MARGIN_PARAMS.volScanMin, MARGIN_PARAMS.volScanFraction * sigma);
  const r = ratePct / 100;
  const b = carry ?? r;

  const scenarioLoss = (set: Leg[]) => {
    const value = (S: number, vs: number) => {
      let v = 0;
      for (const l of set) {
        const q = side(l) * l.lots * s.lotSize;
        const T = yearsToExpiry(l.expiry, now);
        if (l.instrument === "FUT") { v += q * S * Math.exp(b * T); continue; }
        const legSigma = Math.max((l.iv > 0 ? l.iv / 100 : sigma) + vs, 0.01);
        v += q * bsmPrice(l.instrument, S, l.strike, T, r, b, legSigma);
      }
      return v;
    };
    const base = value(spot, 0);
    let worst = 0;
    for (const f of [0, 1 / 3, -1 / 3, 2 / 3, -2 / 3, 1, -1]) for (const vs of [volScan, -volScan]) worst = Math.max(worst, base - value(spot * (1 + f * scan), vs));
    for (const f of [2, -2]) worst = Math.max(worst, MARGIN_PARAMS.extremeWeight * (base - value(spot * (1 + f * scan), 0)));
    return worst;
  };

  const marginFor = (set: Leg[]) => {
    let futNotional = 0, longPremium = 0, shortPremium = 0, elm = 0, expiryElm = 0;
    const shortQty = { CE: 0, PE: 0 }, longQty = { CE: 0, PE: 0 };
    const shorts: { l: Leg; q: number }[] = [];
    for (const l of set) {
      const q = l.lots * s.lotSize;
      if (l.instrument === "FUT") { futNotional += q * spot; continue; }
      if (l.side === "SELL") { shortQty[l.instrument] += q; shortPremium += q * l.price; shorts.push({ l, q }); }
      else { longQty[l.instrument] += q; longPremium += q * l.price; }
    }
    let netShort = 0;
    const hedgedFrac = { CE: 0, PE: 0 };
    for (const t of ["CE", "PE"] as const) {
      const net = Math.max(shortQty[t] - longQty[t], 0);
      netShort += net;
      hedgedFrac[t] = shortQty[t] > 0 ? 1 - net / shortQty[t] : 0;
    }
    if (netShort === 0 && shorts.length === 0 && futNotional === 0) {
      const prem = Math.round(longPremium);
      return { span: 0, exposure: 0, expiryElm: 0, premium: prem, total: prem };
    }
    elm += P.elm * futNotional;
    for (const { l, q } of shorts) {
      const t = l.instrument as "CE" | "PE";
      const otm = t === "CE" ? (l.strike - spot) / spot : (spot - l.strike) / spot;
      const rate = otm > MARGIN_PARAMS.deepOtmThreshold ? P.elmDeepOtm : P.elm;
      const factor = 1 - hedgedFrac[t] * (1 - MARGIN_PARAMS.hedgedElmFactor);
      elm += rate * q * spot * factor;
      if (isIndex && isExpiryDay(l.expiry, now)) expiryElm += P.expiryDayElm * q * spot;
    }
    const somc = P.somc * netShort * spot;
    const span = Math.max(scenarioLoss(set), somc, P.futFloor * futNotional);
    const premium = Math.max(longPremium - shortPremium, 0);
    const exposure = elm + expiryElm;
    return { span, exposure, expiryElm, premium, total: span + exposure + premium };
  };

  const m = marginFor(legs);
  const unhedged = legs.reduce((a, l) => a + marginFor([l]).total, 0);
  const note = m.span === 0 && m.exposure === 0
    ? "Long options only: you pay the premium; no SPAN or exposure margin."
    : `Estimate: 16-scenario SPAN (price scan ${(scan * 100).toFixed(1)}%, vol scan ${(volScan * 100).toFixed(1)} pts) + ELM ${isIndex ? "2% (3% deep OTM)" : "3.5% (5.25% deep OTM)"}${m.expiryElm > 0 ? " + 2% expiry-day ELM on short index options" : ""}. Brokers differ by about ±15%.`;
  return {
    span: Math.round(m.span),
    exposure: Math.round(m.exposure),
    expiryDayElm: Math.round(m.expiryElm),
    premium: Math.round(m.premium),
    total: Math.round(m.total),
    unhedged: Math.round(unhedged),
    note,
  };
}
