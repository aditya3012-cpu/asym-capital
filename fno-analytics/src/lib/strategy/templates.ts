import type { Chain, FuturesContract } from "../types";
import { atmStrike } from "../analytics/oi";
import { atmIV, refPrice } from "../analytics/vol";
import { bsmPrice } from "../pricing/bsm";
import { daysToExpiry, expiryKey, yearsToExpiry } from "../pricing/black76";
import { DEFAULT_RATE } from "../constants";
import type { Instrument, Leg, Side } from "./types";

export type View = "Bullish" | "Bearish" | "Neutral" | "Volatile";

export interface TemplateCtx {
  atm: number;
  /** strike unit used for spacing (multiple of the exchange step) */
  step: number;
  expiry: string;
  nextExpiry?: string;
  futExpiry: string;
}

export interface Template {
  id: string;
  name: string;
  view: View;
  risk: "defined" | "undefined";
  /** Uses a second (later) option expiry: calendars and diagonals. */
  multiExpiry?: boolean;
  description: string;
  build: (ctx: TemplateCtx) => Omit<Leg, "id" | "price" | "iv">[];
}

const L = (instrument: Instrument, side: Side, strike: number, expiry: string, lots = 1): Omit<Leg, "id" | "price" | "iv"> => ({ instrument, side, strike, expiry, lots });

export const TEMPLATES: Template[] = [
  // Bullish
  { id: "long-call", name: "Long Call", view: "Bullish", risk: "defined", description: "Buy an ATM call. Unlimited upside, premium at risk.", build: ({ atm, expiry }) => [L("CE", "BUY", atm, expiry)] },
  { id: "short-put", name: "Short Put", view: "Bullish", risk: "undefined", description: "Sell an OTM put and collect premium.", build: ({ atm, step, expiry }) => [L("PE", "SELL", atm - 2 * step, expiry)] },
  { id: "bull-call-spread", name: "Bull Call Spread", view: "Bullish", risk: "defined", description: "Buy ATM call, sell OTM call. Debit, defined risk.", build: ({ atm, step, expiry }) => [L("CE", "BUY", atm, expiry), L("CE", "SELL", atm + 2 * step, expiry)] },
  { id: "bull-put-spread", name: "Bull Put Spread", view: "Bullish", risk: "defined", description: "Sell OTM put, buy a further OTM put. Credit, defined risk.", build: ({ atm, step, expiry }) => [L("PE", "SELL", atm - step, expiry), L("PE", "BUY", atm - 3 * step, expiry)] },
  { id: "risk-reversal-bull", name: "Bullish Risk Reversal", view: "Bullish", risk: "undefined", description: "Sell OTM put to fund an OTM call.", build: ({ atm, step, expiry }) => [L("PE", "SELL", atm - 2 * step, expiry), L("CE", "BUY", atm + 2 * step, expiry)] },
  { id: "synthetic-long", name: "Synthetic Long", view: "Bullish", risk: "undefined", description: "Long ATM call + short ATM put: behaves like long futures.", build: ({ atm, expiry }) => [L("CE", "BUY", atm, expiry), L("PE", "SELL", atm, expiry)] },
  { id: "call-ratio-backspread", name: "Call Ratio Backspread", view: "Bullish", risk: "defined", description: "Sell 1 ATM call, buy 2 OTM calls. Profits from a sharp rally.", build: ({ atm, step, expiry }) => [L("CE", "SELL", atm, expiry), L("CE", "BUY", atm + 2 * step, expiry, 2)] },
  { id: "jade-lizard", name: "Jade Lizard", view: "Bullish", risk: "undefined", description: "Short put + short call spread; no upside risk if credit > call-spread width.", build: ({ atm, step, expiry }) => [L("PE", "SELL", atm - 2 * step, expiry), L("CE", "SELL", atm + 2 * step, expiry), L("CE", "BUY", atm + 3 * step, expiry)] },
  { id: "diagonal-call", multiExpiry: true, name: "Call Diagonal", view: "Bullish", risk: "defined", description: "Buy next-expiry ITM call, sell near-expiry OTM call.", build: ({ atm, step, expiry, nextExpiry }) => [L("CE", "BUY", atm - step, nextExpiry ?? expiry), L("CE", "SELL", atm + step, expiry)] },
  { id: "long-fut", name: "Long Futures", view: "Bullish", risk: "undefined", description: "Buy one futures lot.", build: ({ atm, futExpiry }) => [L("FUT", "BUY", atm, futExpiry)] },
  { id: "covered-call", name: "Covered Call (Fut)", view: "Bullish", risk: "undefined", description: "Long futures + short OTM call.", build: ({ atm, step, expiry, futExpiry }) => [L("FUT", "BUY", atm, futExpiry), L("CE", "SELL", atm + 2 * step, expiry)] },
  { id: "protective-put", name: "Protective Put (Fut)", view: "Bullish", risk: "defined", description: "Long futures + long OTM put.", build: ({ atm, step, expiry, futExpiry }) => [L("FUT", "BUY", atm, futExpiry), L("PE", "BUY", atm - 2 * step, expiry)] },
  { id: "collar", name: "Collar (Fut)", view: "Bullish", risk: "defined", description: "Long futures, long OTM put, short OTM call.", build: ({ atm, step, expiry, futExpiry }) => [L("FUT", "BUY", atm, futExpiry), L("PE", "BUY", atm - 2 * step, expiry), L("CE", "SELL", atm + 2 * step, expiry)] },
  // Bearish
  { id: "long-put", name: "Long Put", view: "Bearish", risk: "defined", description: "Buy an ATM put.", build: ({ atm, expiry }) => [L("PE", "BUY", atm, expiry)] },
  { id: "short-call", name: "Short Call", view: "Bearish", risk: "undefined", description: "Sell an OTM call and collect premium.", build: ({ atm, step, expiry }) => [L("CE", "SELL", atm + 2 * step, expiry)] },
  { id: "bear-put-spread", name: "Bear Put Spread", view: "Bearish", risk: "defined", description: "Buy ATM put, sell OTM put. Debit, defined risk.", build: ({ atm, step, expiry }) => [L("PE", "BUY", atm, expiry), L("PE", "SELL", atm - 2 * step, expiry)] },
  { id: "bear-call-spread", name: "Bear Call Spread", view: "Bearish", risk: "defined", description: "Sell OTM call, buy a further OTM call. Credit, defined risk.", build: ({ atm, step, expiry }) => [L("CE", "SELL", atm + step, expiry), L("CE", "BUY", atm + 3 * step, expiry)] },
  { id: "risk-reversal-bear", name: "Bearish Risk Reversal", view: "Bearish", risk: "undefined", description: "Sell OTM call to fund an OTM put.", build: ({ atm, step, expiry }) => [L("CE", "SELL", atm + 2 * step, expiry), L("PE", "BUY", atm - 2 * step, expiry)] },
  { id: "synthetic-short", name: "Synthetic Short", view: "Bearish", risk: "undefined", description: "Long ATM put + short ATM call: behaves like short futures.", build: ({ atm, expiry }) => [L("PE", "BUY", atm, expiry), L("CE", "SELL", atm, expiry)] },
  { id: "put-ratio-backspread", name: "Put Ratio Backspread", view: "Bearish", risk: "defined", description: "Sell 1 ATM put, buy 2 OTM puts. Profits from a sharp fall.", build: ({ atm, step, expiry }) => [L("PE", "SELL", atm, expiry), L("PE", "BUY", atm - 2 * step, expiry, 2)] },
  { id: "short-fut", name: "Short Futures", view: "Bearish", risk: "undefined", description: "Sell one futures lot.", build: ({ atm, futExpiry }) => [L("FUT", "SELL", atm, futExpiry)] },
  // Neutral
  { id: "short-straddle", name: "Short Straddle", view: "Neutral", risk: "undefined", description: "Sell ATM call and put. Maximum theta, unlimited risk.", build: ({ atm, expiry }) => [L("CE", "SELL", atm, expiry), L("PE", "SELL", atm, expiry)] },
  { id: "short-strangle", name: "Short Strangle", view: "Neutral", risk: "undefined", description: "Sell OTM call and OTM put.", build: ({ atm, step, expiry }) => [L("CE", "SELL", atm + 3 * step, expiry), L("PE", "SELL", atm - 3 * step, expiry)] },
  { id: "iron-condor", name: "Iron Condor", view: "Neutral", risk: "defined", description: "Short strangle with long wings. Credit, defined risk.", build: ({ atm, step, expiry }) => [L("PE", "BUY", atm - 5 * step, expiry), L("PE", "SELL", atm - 3 * step, expiry), L("CE", "SELL", atm + 3 * step, expiry), L("CE", "BUY", atm + 5 * step, expiry)] },
  { id: "iron-fly", name: "Iron Butterfly", view: "Neutral", risk: "defined", description: "Short straddle with long wings.", build: ({ atm, step, expiry }) => [L("PE", "BUY", atm - 3 * step, expiry), L("PE", "SELL", atm, expiry), L("CE", "SELL", atm, expiry), L("CE", "BUY", atm + 3 * step, expiry)] },
  { id: "call-butterfly", name: "Long Call Butterfly", view: "Neutral", risk: "defined", description: "Buy 1 ITM, sell 2 ATM, buy 1 OTM call.", build: ({ atm, step, expiry }) => [L("CE", "BUY", atm - 2 * step, expiry), L("CE", "SELL", atm, expiry, 2), L("CE", "BUY", atm + 2 * step, expiry)] },
  { id: "put-butterfly", name: "Long Put Butterfly", view: "Neutral", risk: "defined", description: "Buy 1 OTM, sell 2 ATM, buy 1 ITM put.", build: ({ atm, step, expiry }) => [L("PE", "BUY", atm - 2 * step, expiry), L("PE", "SELL", atm, expiry, 2), L("PE", "BUY", atm + 2 * step, expiry)] },
  { id: "bwb-call", name: "Broken-Wing Call Fly", view: "Neutral", risk: "defined", description: "Call butterfly with a wider upper wing; often entered for a credit.", build: ({ atm, step, expiry }) => [L("CE", "BUY", atm - step, expiry), L("CE", "SELL", atm + step, expiry, 2), L("CE", "BUY", atm + 4 * step, expiry)] },
  { id: "call-condor", name: "Long Call Condor", view: "Neutral", risk: "defined", description: "Buy ITM call, sell two middle calls, buy OTM call.", build: ({ atm, step, expiry }) => [L("CE", "BUY", atm - 3 * step, expiry), L("CE", "SELL", atm - step, expiry), L("CE", "SELL", atm + step, expiry), L("CE", "BUY", atm + 3 * step, expiry)] },
  { id: "call-ratio-spread", name: "Call Ratio Spread", view: "Neutral", risk: "undefined", description: "Buy 1 ATM call, sell 2 OTM calls.", build: ({ atm, step, expiry }) => [L("CE", "BUY", atm, expiry), L("CE", "SELL", atm + 2 * step, expiry, 2)] },
  { id: "put-ratio-spread", name: "Put Ratio Spread", view: "Neutral", risk: "undefined", description: "Buy 1 ATM put, sell 2 OTM puts.", build: ({ atm, step, expiry }) => [L("PE", "BUY", atm, expiry), L("PE", "SELL", atm - 2 * step, expiry, 2)] },
  { id: "calendar-call", multiExpiry: true, name: "Call Calendar", view: "Neutral", risk: "defined", description: "Sell near-expiry ATM call, buy next-expiry ATM call.", build: ({ atm, expiry, nextExpiry }) => [L("CE", "SELL", atm, expiry), L("CE", "BUY", atm, nextExpiry ?? expiry)] },
  { id: "calendar-put", multiExpiry: true, name: "Put Calendar", view: "Neutral", risk: "defined", description: "Sell near-expiry ATM put, buy next-expiry ATM put.", build: ({ atm, expiry, nextExpiry }) => [L("PE", "SELL", atm, expiry), L("PE", "BUY", atm, nextExpiry ?? expiry)] },
  { id: "double-calendar", multiExpiry: true, name: "Double Calendar", view: "Neutral", risk: "defined", description: "Put calendar below and call calendar above spot.", build: ({ atm, step, expiry, nextExpiry }) => [L("PE", "SELL", atm - step, expiry), L("PE", "BUY", atm - step, nextExpiry ?? expiry), L("CE", "SELL", atm + step, expiry), L("CE", "BUY", atm + step, nextExpiry ?? expiry)] },
  { id: "long-box", name: "Long Box", view: "Neutral", risk: "defined", description: "Bull call spread + bear put spread on the same strikes: locks in the strike difference (financing trade).", build: ({ atm, step, expiry }) => [L("CE", "BUY", atm - 2 * step, expiry), L("CE", "SELL", atm + 2 * step, expiry), L("PE", "BUY", atm + 2 * step, expiry), L("PE", "SELL", atm - 2 * step, expiry)] },
  // Volatile
  { id: "long-straddle", name: "Long Straddle", view: "Volatile", risk: "defined", description: "Buy ATM call and put.", build: ({ atm, expiry }) => [L("CE", "BUY", atm, expiry), L("PE", "BUY", atm, expiry)] },
  { id: "long-strangle", name: "Long Strangle", view: "Volatile", risk: "defined", description: "Buy OTM call and OTM put.", build: ({ atm, step, expiry }) => [L("CE", "BUY", atm + 2 * step, expiry), L("PE", "BUY", atm - 2 * step, expiry)] },
  { id: "reverse-iron-condor", name: "Reverse Iron Condor", view: "Volatile", risk: "defined", description: "Long strangle financed by selling further OTM wings.", build: ({ atm, step, expiry }) => [L("PE", "SELL", atm - 5 * step, expiry), L("PE", "BUY", atm - 2 * step, expiry), L("CE", "BUY", atm + 2 * step, expiry), L("CE", "SELL", atm + 5 * step, expiry)] },
  { id: "short-call-butterfly", name: "Short Call Butterfly", view: "Volatile", risk: "defined", description: "Sell wings, buy 2 ATM calls: profits from a move either way.", build: ({ atm, step, expiry }) => [L("CE", "SELL", atm - 2 * step, expiry), L("CE", "BUY", atm, expiry, 2), L("CE", "SELL", atm + 2 * step, expiry)] },
  { id: "strip", name: "Strip", view: "Volatile", risk: "defined", description: "1 ATM call + 2 ATM puts (volatile, bearish tilt).", build: ({ atm, expiry }) => [L("CE", "BUY", atm, expiry), L("PE", "BUY", atm, expiry, 2)] },
  { id: "strap", name: "Strap", view: "Volatile", risk: "defined", description: "2 ATM calls + 1 ATM put (volatile, bullish tilt).", build: ({ atm, expiry }) => [L("CE", "BUY", atm, expiry, 2), L("PE", "BUY", atm, expiry)] },
];

/** Exchange strike step: the most common gap between listed strikes. */
export function strikeStep(chain: Pick<Chain, "rows">): number {
  const ks = [...new Set(chain.rows.map((r) => r.strike))].sort((a, b) => a - b);
  const counts = new Map<number, number>();
  for (let i = 1; i < ks.length; i++) {
    const d = Math.round((ks[i] - ks[i - 1]) * 100) / 100;
    if (d > 0) counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  let best = 0, bestN = -1;
  for (const [d, n] of counts) if (n > bestN || (n === bestN && d < best)) { best = d; bestN = n; }
  return best || 50;
}

let legCounter = 0;
export function newLegId(): string {
  legCounter += 1;
  return `leg-${Date.now().toString(36)}-${legCounter}-${Math.random().toString(36).slice(2, 6)}`;
}

/** Spacing unit: half of the 1σ expected move to expiry, rounded to the exchange strike step (min 1 step). */
export function spacingUnit(chain: Chain, multiplier = 1, now = new Date()): number {
  const step = strikeStep(chain);
  const iv = atmIV(chain);
  const days = daysToExpiry(chain.expiry, now);
  if (!isFinite(iv) || iv <= 0) return step * Math.max(1, Math.round(multiplier));
  const sd = chain.spot * (iv / 100) * Math.sqrt(Math.max(days, 0.5) / 365);
  const unit = Math.round((0.5 * sd * multiplier) / step) * step;
  return Math.max(step, unit);
}

export interface MarketCtx {
  chain: Chain;
  /** Futures ladder for the underlying (to price FUT legs at their own expiry). */
  futures?: FuturesContract[];
  nextExpiry?: string;
  /** Valuation time (defaults to now). */
  now?: Date;
}

export function instantiateTemplate(t: Template, ctx: MarketCtx, multiplier = 1): Leg[] {
  const { chain } = ctx;
  if (!chain.rows.length) return [];
  if (t.multiExpiry && (!ctx.nextExpiry || ctx.nextExpiry === chain.expiry)) return [];
  const atm = atmStrike(chain.rows, refPrice(chain));
  const step = spacingUnit(chain, multiplier, ctx.now);
  const futExpiry = ctx.futures?.[0]?.expiry ?? chain.expiry;
  const legs = t.build({ atm, step, expiry: chain.expiry, nextExpiry: ctx.nextExpiry, futExpiry });
  const strikes = chain.rows.map((r) => r.strike);
  const nearest = (k: number) => strikes.reduce((b, x) => (Math.abs(x - k) < Math.abs(b - k) ? x : b), strikes[0]);
  return legs.map((l) => fillLegFromChain({ ...l, id: newLegId(), price: 0, iv: 0, strike: l.instrument === "FUT" ? l.strike : nearest(l.strike) }, chain, ctx.futures, ctx.now));
}

/** Futures price for an expiry: the listed contract if any, else spot carried at the chain's implied carry. */
export function futuresPriceFor(expiry: string, chain: Chain, futures?: FuturesContract[], now = new Date()): number {
  const listed = futures?.find((f) => expiryKey(f.expiry) === expiryKey(expiry) && f.ltp > 0);
  if (listed) return listed.ltp;
  const b = chain.carry ?? DEFAULT_RATE;
  return Math.round(chain.spot * Math.exp(b * yearsToExpiry(expiry, now)) * 20) / 20;
}

/** Fill a leg's price/IV from the chain; legs on another expiry get a theoretical price at that expiry. */
export function fillLegFromChain(l: Leg, chain: Chain, futures?: FuturesContract[], now = new Date()): Leg {
  if (l.instrument === "FUT") {
    const px = futuresPriceFor(l.expiry, chain, futures, now);
    return { ...l, price: px, iv: 0, strike: px };
  }
  const row = chain.rows.find((r) => r.strike === l.strike);
  const q = row?.[l.instrument];
  const iv = q?.ivCalc && q.ivCalc > 0 ? q.ivCalc : q && q.iv > 0 ? q.iv : atmIV(chain) || 15;
  if (l.expiry !== chain.expiry || !q || !(q.ltp > 0)) {
    const T = yearsToExpiry(l.expiry, now);
    const b = chain.carry ?? DEFAULT_RATE;
    const px = bsmPrice(l.instrument, chain.spot, l.strike, T, DEFAULT_RATE, b, iv / 100);
    return { ...l, price: Math.max(Math.round(px * 20) / 20, 0.05), iv };
  }
  return { ...l, price: q.ltp, iv };
}

/** Short human description of a leg list, e.g. "S 26500CE, B 2x 26700CE". */
export function describeLegs(legs: Leg[]): string {
  return legs.map((l) => `${l.side[0]} ${l.lots > 1 ? l.lots + "x " : ""}${l.instrument === "FUT" ? "FUT " + l.expiry.slice(0, 6) : l.strike + l.instrument}`).join(", ");
}
