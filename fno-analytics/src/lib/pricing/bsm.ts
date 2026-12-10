// Generalized Black-Scholes-Merton (Haug's cost-of-carry form).
//
//   b = r      Black-Scholes on a non-dividend spot
//   b = r - q  spot with continuous dividend yield q
//   b = 0      Black-76 on a futures / forward price (how NSE index options are best priced)
//
// NSE index and stock options are European and cash-settled on the spot at expiry, so pricing
// them on the same-expiry forward (b = 0, S = F) is exact and avoids having to know dividends.
// When we only know spot, we use an *implied* carry b = ln(F/S)/T taken from the futures price
// or from put-call parity, which bakes in dividends and the funding rate the market is using.
//
// Units returned by bsmGreeks (per unit of underlying, i.e. multiply by quantity for rupees):
//   delta  dV/dS                         gamma  d²V/dS²
//   theta  dV per calendar day elapsed   vega   dV per 1 vol point (σ + 0.01)
//   rho    dV per 1% change in r         vanna  dDelta per 1 vol point
//   volga  dVega (per vol pt) per vol pt charm  dDelta per calendar day elapsed
//   speed  dGamma/dS

import { normCdf, normPdf } from "./normal";

export type OptKind = "CE" | "PE";

export interface FullGreeks {
  price: number;
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  rho: number;
  vanna: number;
  volga: number;
  charm: number;
  speed: number;
}

const MIN_T = 1e-10;

function intrinsicFwd(kind: OptKind, S: number, K: number, T: number, r: number, b: number) {
  const fwdDisc = S * Math.exp((b - r) * T);
  const kDisc = K * Math.exp(-r * T);
  return Math.max(kind === "CE" ? fwdDisc - kDisc : kDisc - fwdDisc, 0);
}

export function bsmPrice(kind: OptKind, S: number, K: number, T: number, r: number, b: number, sigma: number): number {
  if (!(S > 0) || !(K > 0)) return kind === "CE" ? Math.max(S - K, 0) : Math.max(K - S, 0);
  if (T <= MIN_T || sigma <= 0) return intrinsicFwd(kind, S, K, Math.max(T, 0), r, b);
  const sqrtT = Math.sqrt(T);
  const vt = sigma * sqrtT;
  const d1 = (Math.log(S / K) + (b + 0.5 * sigma * sigma) * T) / vt;
  const d2 = d1 - vt;
  const carry = Math.exp((b - r) * T);
  const df = Math.exp(-r * T);
  if (kind === "CE") return S * carry * normCdf(d1) - K * df * normCdf(d2);
  return K * df * normCdf(-d2) - S * carry * normCdf(-d1);
}

export function bsmGreeks(kind: OptKind, S: number, K: number, T: number, r: number, b: number, sigma: number): FullGreeks {
  const isCall = kind === "CE";
  if (T <= MIN_T || sigma <= 0 || !(S > 0) || !(K > 0)) {
    const price = intrinsicFwd(kind, S, K, Math.max(T, 0), r, b);
    const itm = isCall ? S > K : S < K;
    return { price, delta: itm ? (isCall ? 1 : -1) : 0, gamma: 0, theta: 0, vega: 0, rho: 0, vanna: 0, volga: 0, charm: 0, speed: 0 };
  }
  const sqrtT = Math.sqrt(T);
  const vt = sigma * sqrtT;
  const d1 = (Math.log(S / K) + (b + 0.5 * sigma * sigma) * T) / vt;
  const d2 = d1 - vt;
  const carry = Math.exp((b - r) * T);
  const df = Math.exp(-r * T);
  const nd1 = normPdf(d1);
  const Nd1 = normCdf(d1), Nd2 = normCdf(d2);
  const Nmd1 = normCdf(-d1), Nmd2 = normCdf(-d2);

  const price = isCall ? S * carry * Nd1 - K * df * Nd2 : K * df * Nmd2 - S * carry * Nmd1;
  const delta = isCall ? carry * Nd1 : carry * (Nd1 - 1);
  const gamma = (carry * nd1) / (S * vt);
  const vegaRaw = S * carry * nd1 * sqrtT; // per 1.00 of vol
  const thetaYear = isCall
    ? (-S * carry * nd1 * sigma) / (2 * sqrtT) - (b - r) * S * carry * Nd1 - r * K * df * Nd2
    : (-S * carry * nd1 * sigma) / (2 * sqrtT) + (b - r) * S * carry * Nmd1 + r * K * df * Nmd2;
  // rho: for a futures underlying (b = 0) only discounting depends on r; otherwise carry moves with r.
  const rhoRaw = b === 0 ? -T * price : isCall ? K * T * df * Nd2 : -K * T * df * Nmd2;
  const vannaRaw = (-carry * nd1 * d2) / sigma; // dDelta/dσ
  const volgaRaw = (vegaRaw * d1 * d2) / sigma; // dVega/dσ
  // charm = dDelta/dt (calendar time passing) = -dDelta/dT
  const common = carry * nd1 * (b / vt - d2 / (2 * T));
  const charmYear = isCall ? -(common + (b - r) * carry * Nd1) : -(common - (b - r) * carry * Nmd1);
  const speed = (-gamma / S) * (1 + d1 / vt);

  return {
    price,
    delta,
    gamma,
    theta: thetaYear / 365,
    vega: vegaRaw / 100,
    rho: rhoRaw / 100,
    vanna: vannaRaw / 100,
    volga: volgaRaw / 10000,
    charm: charmYear / 365,
    speed,
  };
}

export interface IVResult {
  iv: number; // decimal, NaN if no solution
  status: "ok" | "below-intrinsic" | "above-max" | "no-time" | "no-price";
}

/**
 * Implied volatility by safeguarded Newton-Raphson inside a shrinking bracket (falls back to
 * bisection whenever Newton leaves the bracket or vega is tiny). Converges to |price error| < 1e-10
 * relative, or bracket width < 1e-12. Rejects prices outside the no-arbitrage bounds.
 */
export function impliedVolDetailed(kind: OptKind, S: number, K: number, T: number, r: number, b: number, price: number): IVResult {
  if (!(price > 0)) return { iv: NaN, status: "no-price" };
  if (T <= MIN_T) return { iv: NaN, status: "no-time" };
  const lower = intrinsicFwd(kind, S, K, T, r, b);
  const upper = kind === "CE" ? S * Math.exp((b - r) * T) : K * Math.exp(-r * T);
  if (price <= lower + 1e-12) return { iv: NaN, status: "below-intrinsic" };
  if (price >= upper - 1e-12) return { iv: NaN, status: "above-max" };

  let lo = 1e-6, hi = 10;
  // Brenner-Subrahmanyam for near-ATM, Corrado-Miller-style adjustment away from ATM.
  const F = S * Math.exp(b * T);
  const pFwd = price * Math.exp(r * T);
  const xx = kind === "CE" ? pFwd - (F - K) / 2 : pFwd - (K - F) / 2;
  const disc = xx * xx - ((F - K) * (F - K)) / Math.PI;
  let sigma = (Math.sqrt(2 * Math.PI / T) / (F + K)) * (xx + Math.sqrt(Math.max(disc, 0)));
  if (!isFinite(sigma) || sigma <= lo || sigma >= hi) sigma = 0.3;

  const tol = Math.max(1e-10 * price, 1e-12);
  for (let i = 0; i < 100; i++) {
    const g = bsmGreeks(kind, S, K, T, r, b, sigma);
    const diff = g.price - price;
    if (Math.abs(diff) < tol) return { iv: sigma, status: "ok" };
    if (diff > 0) hi = sigma; else lo = sigma;
    const vegaRaw = g.vega * 100;
    let next = vegaRaw > 1e-12 ? sigma - diff / vegaRaw : NaN;
    if (!isFinite(next) || next <= lo || next >= hi) next = 0.5 * (lo + hi);
    sigma = next;
    if (hi - lo < 1e-12) return { iv: sigma, status: "ok" };
  }
  return { iv: sigma, status: "ok" };
}

export function impliedVolBsm(kind: OptKind, S: number, K: number, T: number, r: number, b: number, price: number): number {
  return impliedVolDetailed(kind, S, K, T, r, b, price).iv;
}

/** Risk-neutral probability that S_T > K (N(d2)), given vol σ and carry b. */
export function probAbove(S: number, K: number, T: number, b: number, sigma: number): number {
  if (T <= MIN_T || sigma <= 0) return S > K ? 1 : 0;
  const vt = sigma * Math.sqrt(T);
  const d2 = (Math.log(S / K) + (b - 0.5 * sigma * sigma) * T) / vt;
  return normCdf(d2);
}
