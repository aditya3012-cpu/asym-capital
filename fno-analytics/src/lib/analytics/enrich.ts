import type { Chain, OptionQuote } from "../types";
import { impliedCarry, impliedVol, yearsToExpiry } from "../pricing/black76";
import { bsmGreeks } from "../pricing/bsm";
import { DEFAULT_RATE } from "../constants";
import { classifyBuildup } from "./oi";
import { impliedForward } from "./forward";

/**
 * Add the forward, implied carry, solved IV, Greeks, intrinsic/time value and buildup labels to
 * every quote in a chain.
 *
 * Forward for the chain's expiry, in order of preference:
 *   1. a futures price for the *same* expiry (passed in as chain.futures by the data layer),
 *   2. put-call parity on the strikes around spot (works for weekly expiries with no future),
 *   3. spot·e^{rT}.
 * IV is solved with Black-76 on that forward; Greeks are reported per unit of *spot* (generalized
 * BSM with the implied carry), which is what the P&L and position Greeks are measured in.
 */
export function enrichChain(chain: Chain, now = new Date(), r = DEFAULT_RATE): Chain {
  const T = yearsToExpiry(chain.expiry, now);
  let forward: number, forwardSource: Chain["forwardSource"];
  if (chain.futures && chain.futures > 0) {
    forward = chain.futures;
    forwardSource = "futures";
  } else {
    const p = impliedForward(chain.rows, chain.spot, T, r);
    if (p) { forward = p.forward; forwardSource = "parity"; }
    else { forward = chain.spot * Math.exp(r * T); forwardSource = "model"; }
  }
  const carry = impliedCarry(chain.spot, forward, T) || r;
  for (const row of chain.rows) {
    for (const side of ["CE", "PE"] as const) {
      const q = row[side];
      if (q) enrichQuote(q, side, chain.spot, forward, T, r, carry);
    }
  }
  return { ...chain, forward: round2(forward), forwardSource, carry };
}

function enrichQuote(q: OptionQuote, side: "CE" | "PE", S: number, F: number, T: number, r: number, b: number) {
  const intr = Math.max(side === "CE" ? S - q.strike : q.strike - S, 0);
  q.intrinsic = round2(intr);
  q.timeValue = round2(Math.max(q.ltp - intr, 0));
  let sigma = NaN;
  if (q.ltp > 0 && T > 0) sigma = impliedVol(side, F, q.strike, T, r, q.ltp);
  if (!isFinite(sigma) && q.iv > 0) sigma = q.iv / 100;
  if (isFinite(sigma) && sigma > 0 && T > 0) {
    q.ivCalc = Math.round(sigma * 10000) / 100;
    const g = bsmGreeks(side, S, q.strike, T, r, b, sigma);
    q.delta = round(g.delta, 4);
    q.gamma = round(g.gamma, 6);
    q.theta = round(g.theta, 4);
    q.vega = round(g.vega, 4);
    q.rho = round(g.rho, 4);
  } else {
    q.ivCalc = undefined;
  }
  const prevLtp = q.ltp - q.change;
  const pctPrice = prevLtp > 0 ? (q.change / prevLtp) * 100 : 0;
  const prevOI = q.oi - q.oiChange;
  const pctOI = prevOI > 0 ? (q.oiChange / prevOI) * 100 : q.oiChange > 0 ? 100 : 0;
  q.buildup = classifyBuildup(pctPrice, pctOI, 0.5, 2);
}

function round(x: number, d: number) {
  const m = 10 ** d;
  return Math.round(x * m) / m;
}
function round2(x: number) {
  return Math.round(x * 100) / 100;
}
