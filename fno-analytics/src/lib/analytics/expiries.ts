import type { Buildup, Chain } from "../types";
import { daysToExpiry } from "../pricing/black76";
import { atmStrike, maxPain, oiWalls, pcr } from "./oi";
import { atmIV, refPrice } from "./vol";

/** One expiry's positioning summary: the "by expiry" view of PCR, max pain and OI walls. */
export interface ExpirySummary {
  expiry: string;
  days: number;
  forward: number;
  atmIv: number;
  pcrOi: number;
  pcrVol: number;
  maxPain: number;
  ceOI: number;
  peOI: number;
  ceOIChange: number;
  peOIChange: number;
  callWall: number | null;
  putWall: number | null;
  /** Share of all listed option OI (both sides) that sits in this expiry, %. */
  oiShare: number;
}

export function expirySummaries(chains: Chain[], now: Date): ExpirySummary[] {
  const totalOi = chains.reduce((a, c) => a + c.totals.ceOI + c.totals.peOI, 0);
  return chains.map((c) => {
    const p = pcr(c);
    const walls = oiWalls(c.rows, c.spot, 1);
    return {
      expiry: c.expiry,
      days: Math.round(daysToExpiry(c.expiry, now) * 10) / 10,
      forward: refPrice(c),
      atmIv: atmIV(c),
      pcrOi: p.oi,
      pcrVol: p.vol,
      maxPain: maxPain(c.rows, c.lotSize).strike,
      ceOI: c.totals.ceOI,
      peOI: c.totals.peOI,
      ceOIChange: c.totals.ceOIChange,
      peOIChange: c.totals.peOIChange,
      callWall: walls.resistance[0]?.strike ?? null,
      putWall: walls.support[0]?.strike ?? null,
      oiShare: totalOi > 0 ? ((c.totals.ceOI + c.totals.peOI) / totalOi) * 100 : NaN,
    };
  });
}

export interface BuildupCell {
  ce?: Buildup;
  pe?: Buildup;
  ceOIChange: number;
  peOIChange: number;
}

export interface BuildupMatrix {
  strikes: number[];
  expiries: string[];
  /** cells[strikeIndex][expiryIndex]; null where the strike is not listed for that expiry. */
  cells: (BuildupCell | null)[][];
  /** Largest |PE chg − CE chg| in the grid, for colour scaling. */
  scale: number;
}

/**
 * Strike × expiry buildup grid around the nearest expiry's ATM strike. Strikes come from the nearest
 * chain (the finest grid); a cell is null when that strike is not listed in a later expiry.
 */
export function buildupMatrix(chains: Chain[], halfWidth = 8): BuildupMatrix {
  if (!chains.length) return { strikes: [], expiries: [], cells: [], scale: 1 };
  const near = chains[0];
  const atm = atmStrike(near.rows, refPrice(near));
  const idx = near.rows.findIndex((r) => r.strike === atm);
  const strikes = near.rows.slice(Math.max(0, idx - halfWidth), idx + halfWidth + 1).map((r) => r.strike);
  let scale = 0;
  const cells = strikes.map((k) =>
    chains.map((c) => {
      const row = c.rows.find((r) => r.strike === k);
      if (!row || (!row.CE && !row.PE)) return null;
      const cell: BuildupCell = { ce: row.CE?.buildup, pe: row.PE?.buildup, ceOIChange: row.CE?.oiChange ?? 0, peOIChange: row.PE?.oiChange ?? 0 };
      scale = Math.max(scale, Math.abs(cell.peOIChange - cell.ceOIChange));
      return cell;
    }),
  );
  return { strikes, expiries: chains.map((c) => c.expiry), cells, scale: scale || 1 };
}
