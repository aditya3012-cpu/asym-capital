// Black-76 option pricing on a forward/futures price, plus Greeks and an IV solver.
// All vols are decimals here (0.15 = 15%). T is in years.

export function normCdf(x: number): number {
  // Abramowitz-Stegun 7.1.26 with high accuracy
  const a1 = 0.254829592,
    a2 = -0.284496736,
    a3 = 1.421413741,
    a4 = -1.453152027,
    a5 = 1.061405429,
    p = 0.3275911;
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + p * ax);
  const y = 1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-ax * ax);
  return 0.5 * (1 + sign * y);
}

export function normPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

export type OptKind = "CE" | "PE";

export interface Greeks {
  price: number;
  delta: number;
  gamma: number;
  theta: number; // per calendar day, in price units
  vega: number; // per 1 vol point (1%)
  rho: number; // per 1% rate
}

/** Black-76 price. F = forward, K = strike, T years, r cont. rate (discounting), sigma decimal. */
export function black76Price(kind: OptKind, F: number, K: number, T: number, r: number, sigma: number): number {
  if (T <= 0 || sigma <= 0) {
    return Math.max(kind === "CE" ? F - K : K - F, 0) * Math.exp(-r * Math.max(T, 0));
  }
  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(F / K) + 0.5 * sigma * sigma * T) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  const df = Math.exp(-r * T);
  if (kind === "CE") return df * (F * normCdf(d1) - K * normCdf(d2));
  return df * (K * normCdf(-d2) - F * normCdf(-d1));
}

export function black76Greeks(kind: OptKind, F: number, K: number, T: number, r: number, sigma: number): Greeks {
  if (T <= 0 || sigma <= 0) {
    const intrinsic = Math.max(kind === "CE" ? F - K : K - F, 0);
    const itm = intrinsic > 0;
    return {
      price: intrinsic,
      delta: kind === "CE" ? (itm ? 1 : 0) : itm ? -1 : 0,
      gamma: 0,
      theta: 0,
      vega: 0,
      rho: 0,
    };
  }
  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(F / K) + 0.5 * sigma * sigma * T) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  const df = Math.exp(-r * T);
  const pdf = normPdf(d1);
  const price = black76Price(kind, F, K, T, r, sigma);
  const delta = kind === "CE" ? df * normCdf(d1) : -df * normCdf(-d1);
  const gamma = (df * pdf) / (F * sigma * sqrtT);
  const vega = (df * F * pdf * sqrtT) / 100; // per 1 vol point
  // theta per year
  const common = -(df * F * pdf * sigma) / (2 * sqrtT);
  const thetaYear =
    kind === "CE"
      ? common - r * K * df * normCdf(d2) + r * F * df * normCdf(d1)
      : common + r * K * df * normCdf(-d2) - r * F * df * normCdf(-d1);
  const theta = thetaYear / 365;
  const rho = (kind === "CE" ? -T * price : -T * price) / 100; // Black-76 rho (discounting only), per 1%
  return { price, delta, gamma, theta, vega, rho };
}

/** Solve implied vol (decimal) from a market price. Returns NaN if no solution. */
export function impliedVol(kind: OptKind, F: number, K: number, T: number, r: number, mkt: number): number {
  if (T <= 0 || mkt <= 0) return NaN;
  const df = Math.exp(-r * T);
  const intrinsic = df * Math.max(kind === "CE" ? F - K : K - F, 0);
  if (mkt <= intrinsic + 1e-9) return NaN;
  // Initial guess (Brenner-Subrahmanyam)
  let sigma = Math.max(0.05, Math.sqrt((2 * Math.PI) / T) * (mkt / F));
  let lo = 1e-4,
    hi = 5;
  for (let i = 0; i < 100; i++) {
    const g = black76Greeks(kind, F, K, T, r, sigma);
    const diff = g.price - mkt;
    if (Math.abs(diff) < 1e-6) return sigma;
    if (diff > 0) hi = sigma;
    else lo = sigma;
    const vegaRaw = g.vega * 100;
    let next = sigma - diff / vegaRaw;
    if (!isFinite(next) || next <= lo || next >= hi || vegaRaw < 1e-8) next = 0.5 * (lo + hi);
    sigma = next;
    if (hi - lo < 1e-7) break;
  }
  return sigma;
}

/** Years to a DD-Mon-YYYY expiry at 15:30 IST from `now`. Never negative. */
export function yearsToExpiry(expiry: string, now: Date = new Date()): number {
  const t = expiryDate(expiry).getTime() - now.getTime();
  return Math.max(t, 0) / (365 * 24 * 3600 * 1000);
}

export function daysToExpiry(expiry: string, now: Date = new Date()): number {
  return yearsToExpiry(expiry, now) * 365;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Parse DD-Mon-YYYY to a Date at 15:30 IST (10:00 UTC). */
export function expiryDate(expiry: string): Date {
  const [d, m, y] = expiry.split("-");
  const mi = MONTHS.findIndex((x) => x.toLowerCase() === m.toLowerCase());
  return new Date(Date.UTC(Number(y), mi, Number(d), 10, 0, 0));
}

export function formatExpiry(d: Date): string {
  return `${String(d.getUTCDate()).padStart(2, "0")}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
}

/** Forward price from spot under continuous carry r over T years. */
export function forwardFromSpot(spot: number, r: number, T: number): number {
  return spot * Math.exp(r * T);
}
