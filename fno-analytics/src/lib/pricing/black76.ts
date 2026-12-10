// Black-76 wrappers (futures/forward underlying, b = 0) and expiry/time utilities.
// All vols are decimals (0.15 = 15%). T is in years (calendar days / 365).

import { bsmGreeks, bsmPrice, impliedVolBsm, type FullGreeks, type OptKind } from "./bsm";

export { normCdf, normPdf, normInv } from "./normal";
export type { OptKind, FullGreeks } from "./bsm";

export type Greeks = FullGreeks;

/** Black-76 price. F = forward, K = strike, T years, r cont. rate (discounting), sigma decimal. */
export function black76Price(kind: OptKind, F: number, K: number, T: number, r: number, sigma: number): number {
  return bsmPrice(kind, F, K, T, r, 0, sigma);
}

/** Black-76 Greeks with respect to the forward F (delta is the futures hedge ratio). */
export function black76Greeks(kind: OptKind, F: number, K: number, T: number, r: number, sigma: number): FullGreeks {
  return bsmGreeks(kind, F, K, T, r, 0, sigma);
}

/** Solve Black-76 implied vol (decimal) from a market price. NaN if outside no-arbitrage bounds. */
export function impliedVol(kind: OptKind, F: number, K: number, T: number, r: number, mkt: number): number {
  return impliedVolBsm(kind, F, K, T, r, 0, mkt);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const YEAR_MS = 365 * 24 * 3600 * 1000;

const expiryCache = new Map<string, number>();

/** Parse an NSE expiry ("DD-Mon-YYYY", also tolerates "DD-MON-YYYY" and "YYYY-MM-DD") to 15:30 IST (10:00 UTC). */
export function expiryDate(expiry: string): Date {
  let t = expiryCache.get(expiry);
  if (t === undefined) {
    t = parseExpiry(expiry).getTime();
    if (expiryCache.size > 2000) expiryCache.clear();
    expiryCache.set(expiry, t);
  }
  return new Date(t);
}

function parseExpiry(expiry: string): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(expiry)) {
    const [y, m, d] = expiry.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d, 10, 0, 0));
  }
  const match = /^(\d{1,2})-([A-Za-z]{3,9})-(\d{4})$/.exec(expiry.trim());
  if (!match) return new Date(NaN);
  const [, d, m, y] = match;
  const mi = MONTHS.findIndex((x) => x.toLowerCase() === m.slice(0, 3).toLowerCase());
  const day = Number(d);
  if (mi < 0 || day < 1 || day > 31) return new Date(NaN);
  const dt = new Date(Date.UTC(Number(y), mi, day, 10, 0, 0));
  return dt.getUTCMonth() === mi ? dt : new Date(NaN); // rejects 31-Feb etc.
}

export function isValidExpiry(expiry: string): boolean {
  return isFinite(expiryDate(expiry).getTime());
}

/** Years to expiry (15:30 IST) from `now`. Never negative. */
export function yearsToExpiry(expiry: string, now: Date = new Date()): number {
  let e = expiryCache.get(expiry);
  if (e === undefined) e = expiryDate(expiry).getTime();
  const t = e - now.getTime();
  return isFinite(t) ? Math.max(t, 0) / YEAR_MS : 0;
}

export function daysToExpiry(expiry: string, now: Date = new Date()): number {
  return yearsToExpiry(expiry, now) * 365;
}

export function formatExpiry(d: Date): string {
  return `${String(d.getUTCDate()).padStart(2, "0")}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
}

/** Sort key for DD-Mon-YYYY expiries. */
export function expiryKey(e: string): number {
  const t = expiryDate(e).getTime();
  return isFinite(t) ? t : Number.MAX_SAFE_INTEGER;
}

export function sortExpiries(list: string[]): string[] {
  return [...new Set(list)].sort((a, b) => expiryKey(a) - expiryKey(b));
}

/** Forward price from spot under continuous carry `b` over T years. */
export function forwardFromSpot(spot: number, b: number, T: number): number {
  return spot * Math.exp(b * T);
}

/** Implied continuous carry from a forward and spot: b = ln(F/S)/T. */
export function impliedCarry(spot: number, forward: number, T: number): number {
  if (!(spot > 0) || !(forward > 0) || T <= 1e-8) return 0;
  return Math.log(forward / spot) / T;
}
