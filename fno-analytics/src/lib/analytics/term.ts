// Term structure and surface from enriched chains, one per expiry.
import type { Chain, TermPoint } from "../types";
import { daysToExpiry } from "../pricing/black76";
import { atmIV, atmStraddle, cleanSmile, refPrice, skewMetrics, smileAt } from "./vol";

/** Moneyness buckets (% of forward) used for the surface grid. */
export const SURFACE_BUCKETS = [-10, -5, -2.5, 0, 2.5, 5, 10] as const;

export function termPoint(chain: Chain, now = new Date()): TermPoint {
  const F = refPrice(chain);
  const smile = cleanSmile(chain.rows, F);
  const surface: Record<string, number | null> = {};
  for (const b of SURFACE_BUCKETS) {
    const k = Math.log(1 + b / 100);
    // Only report buckets inside the quoted strike range (no flat extrapolation in a surface grid).
    const inside = smile.length >= 2 && k >= smile[0].k - 1e-9 && k <= smile[smile.length - 1].k + 1e-9;
    const v = inside ? smileAt(smile, k) : NaN;
    surface[String(b)] = isFinite(v) ? Math.round(v * 100) / 100 : null;
  }
  const sk = skewMetrics(chain);
  const st = atmStraddle(chain);
  return {
    expiry: chain.expiry,
    days: Math.round(daysToExpiry(chain.expiry, now) * 100) / 100,
    forward: F,
    atmIv: Math.round(atmIV(chain) * 100) / 100,
    straddle: st?.price,
    skew25: sk.skew25 === null ? null : Math.round(sk.skew25 * 100) / 100,
    fly25: sk.fly25 === null ? null : Math.round(sk.fly25 * 100) / 100,
    surface,
  };
}

/**
 * Constant-maturity ATM IV (%) at `days`, interpolating total variance σ²T linearly in T between
 * the bracketing expiries (flat vol outside the range). The usual way to build a "30-day IV".
 */
export function constantMaturityIv(points: Pick<TermPoint, "days" | "atmIv">[], days = 30): number {
  const pts = points.filter((p) => p.days > 0 && isFinite(p.atmIv) && p.atmIv > 0).sort((a, b) => a.days - b.days);
  if (!pts.length) return NaN;
  if (days <= pts[0].days) return pts[0].atmIv;
  const last = pts[pts.length - 1];
  if (days >= last.days) return last.atmIv;
  let i = 1;
  while (pts[i].days < days) i++;
  const a = pts[i - 1], b = pts[i];
  const va = (a.atmIv / 100) ** 2 * a.days, vb = (b.atmIv / 100) ** 2 * b.days;
  const v = va + ((vb - va) * (days - a.days)) / (b.days - a.days);
  return Math.sqrt(Math.max(v, 0) / days) * 100;
}

/** Forward variance (as vol %) between consecutive expiries: σ_fwd² = (σ₂²T₂ − σ₁²T₁)/(T₂ − T₁). */
export function forwardVols(points: Pick<TermPoint, "days" | "atmIv" | "expiry">[]) {
  const pts = [...points].filter((p) => p.days > 0 && isFinite(p.atmIv)).sort((a, b) => a.days - b.days);
  const out: { from: string; to: string; vol: number | null }[] = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const dv = (b.atmIv / 100) ** 2 * b.days - (a.atmIv / 100) ** 2 * a.days;
    const dt = b.days - a.days;
    out.push({ from: a.expiry, to: b.expiry, vol: dt > 0 && dv > 0 ? Math.sqrt(dv / dt) * 100 : null });
  }
  return out;
}

/** Annualised close-to-close realised vol (%) from a price series (oldest first). */
export function realisedVol(closes: number[], periodsPerYear = 252): number {
  const r: number[] = [];
  for (let i = 1; i < closes.length; i++) if (closes[i] > 0 && closes[i - 1] > 0) r.push(Math.log(closes[i] / closes[i - 1]));
  if (r.length < 2) return NaN;
  const m = r.reduce((a, b) => a + b, 0) / r.length;
  const v = r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1);
  return Math.sqrt(v * periodsPerYear) * 100;
}
