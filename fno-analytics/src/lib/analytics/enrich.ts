import type { Chain, OptionQuote } from "../types";
import { black76Greeks, impliedVol, yearsToExpiry } from "../pricing/black76";
import { classifyBuildup, syntheticFuture } from "./oi";

const RATE = 0.065;

/** Add solved IV, Greeks, intrinsic/time value and buildup labels to every quote in a chain. */
export function enrichChain(chain: Chain, now = new Date()): Chain {
  const T = yearsToExpiry(chain.expiry, now);
  const F = chain.futures ?? syntheticFuture(chain.rows, chain.spot) ?? chain.spot * Math.exp(RATE * T);
  const fut = chain.futures ?? F;
  for (const row of chain.rows) {
    for (const side of ["CE", "PE"] as const) {
      const q = row[side];
      if (!q) continue;
      enrichQuote(q, side, fut, T);
    }
  }
  return { ...chain, futures: chain.futures ?? Math.round(fut * 100) / 100 };
}

function enrichQuote(q: OptionQuote, side: "CE" | "PE", F: number, T: number) {
  const intr = Math.max(side === "CE" ? F - q.strike : q.strike - F, 0);
  q.intrinsic = Math.round(intr * 100) / 100;
  q.timeValue = Math.round(Math.max(q.ltp - intr, 0) * 100) / 100;
  let sigma = NaN;
  if (q.ltp > 0 && T > 0) sigma = impliedVol(side, F, q.strike, T, RATE, q.ltp);
  if (!isFinite(sigma) && q.iv > 0) sigma = q.iv / 100;
  if (isFinite(sigma) && sigma > 0) {
    q.ivCalc = Math.round(sigma * 10000) / 100;
    const g = black76Greeks(side, F, q.strike, T, RATE, sigma);
    q.delta = round4(g.delta);
    q.gamma = round4(g.gamma * 100) / 100; // keep precision
    q.theta = round4(g.theta);
    q.vega = round4(g.vega);
    q.rho = round4(g.rho);
  }
  const prevLtp = q.ltp - q.change;
  const pctPrice = prevLtp > 0 ? (q.change / prevLtp) * 100 : 0;
  const prevOI = q.oi - q.oiChange;
  const pctOI = prevOI > 0 ? (q.oiChange / prevOI) * 100 : q.oiChange > 0 ? 100 : 0;
  q.buildup = classifyBuildup(pctPrice, pctOI, 0.5, 2);
}

function round4(x: number) {
  return Math.round(x * 10000) / 10000;
}
