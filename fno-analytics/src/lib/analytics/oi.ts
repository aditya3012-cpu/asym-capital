import type { Buildup, Chain, ChainRow } from "../types";

/** Classify price/OI change into the four buildup states. */
export function classifyBuildup(pctPriceChange: number, pctOIChange: number, minPrice = 0.1, minOI = 1): Buildup {
  if (!isFinite(pctPriceChange) || !isFinite(pctOIChange)) return "Neutral";
  if (Math.abs(pctPriceChange) < minPrice || Math.abs(pctOIChange) < minOI) return "Neutral";
  if (pctPriceChange > 0 && pctOIChange > 0) return "Long Buildup";
  if (pctPriceChange < 0 && pctOIChange > 0) return "Short Buildup";
  if (pctPriceChange > 0 && pctOIChange < 0) return "Short Covering";
  return "Long Unwinding";
}

export function pcr(chain: Chain) {
  const oi = chain.totals.ceOI > 0 ? chain.totals.peOI / chain.totals.ceOI : NaN;
  const vol = chain.totals.ceVolume > 0 ? chain.totals.peVolume / chain.totals.ceVolume : NaN;
  const chg = chain.totals.ceOIChange !== 0 ? chain.totals.peOIChange / chain.totals.ceOIChange : NaN;
  return { oi, vol, change: chg };
}

/** Max pain: settlement strike minimising total intrinsic payout to buyers. */
/**
 * Max pain: the settlement strike that minimises total payout to option buyers. OI is in contracts,
 * so pass the lot size to get the curve in rupees (the minimising strike does not depend on it).
 */
export function maxPain(rows: ChainRow[], lotSize = 1): { strike: number; pain: number; curve: { strike: number; pain: number }[] } {
  const strikes = rows.map((r) => r.strike);
  const curve = strikes.map((S) => {
    let pain = 0;
    for (const r of rows) {
      if (r.CE) pain += r.CE.oi * Math.max(S - r.strike, 0);
      if (r.PE) pain += r.PE.oi * Math.max(r.strike - S, 0);
    }
    return { strike: S, pain: pain * lotSize };
  });
  let best = curve[0] ?? { strike: NaN, pain: Infinity };
  for (const c of curve) if (c.pain < best.pain) best = c;
  return { strike: best.strike, pain: best.pain, curve };
}

/** OI walls: top call OI strikes at/above spot (resistance) and top put OI strikes at/below spot (support). */
export function oiWalls(rows: ChainRow[], spot: number, n = 3) {
  const resistance = rows
    .filter((r) => r.CE && r.strike >= spot)
    .sort((a, b) => (b.CE!.oi ?? 0) - (a.CE!.oi ?? 0))
    .slice(0, n)
    .map((r) => ({ strike: r.strike, oi: r.CE!.oi, oiChange: r.CE!.oiChange }));
  const support = rows
    .filter((r) => r.PE && r.strike <= spot)
    .sort((a, b) => (b.PE!.oi ?? 0) - (a.PE!.oi ?? 0))
    .slice(0, n)
    .map((r) => ({ strike: r.strike, oi: r.PE!.oi, oiChange: r.PE!.oiChange }));
  return { resistance, support };
}

export function atmStrike(rows: ChainRow[], ref: number): number {
  let best = rows[0]?.strike ?? NaN;
  for (const r of rows) if (Math.abs(r.strike - ref) < Math.abs(best - ref)) best = r.strike;
  return best;
}

/** Highest-OI strike change leaders. */
export function oiChangeLeaders(rows: ChainRow[], n = 5) {
  const ce = rows
    .filter((r) => r.CE)
    .map((r) => ({ strike: r.strike, oiChange: r.CE!.oiChange, oi: r.CE!.oi }))
    .sort((a, b) => b.oiChange - a.oiChange);
  const pe = rows
    .filter((r) => r.PE)
    .map((r) => ({ strike: r.strike, oiChange: r.PE!.oiChange, oi: r.PE!.oi }))
    .sort((a, b) => b.oiChange - a.oiChange);
  return {
    ceAdded: ce.filter((x) => x.oiChange > 0).slice(0, n),
    ceUnwound: ce.filter((x) => x.oiChange < 0).reverse().slice(0, n),
    peAdded: pe.filter((x) => x.oiChange > 0).slice(0, n),
    peUnwound: pe.filter((x) => x.oiChange < 0).reverse().slice(0, n),
  };
}

/** Synthetic futures from put-call parity at ATM: F = K + C - P (undiscounted approx). */
export function syntheticFuture(rows: ChainRow[], spot: number): number | undefined {
  const k = atmStrike(rows, spot);
  const r = rows.find((x) => x.strike === k);
  if (!r?.CE || !r?.PE || r.CE.ltp <= 0 || r.PE.ltp <= 0) return undefined;
  return k + r.CE.ltp - r.PE.ltp;
}
