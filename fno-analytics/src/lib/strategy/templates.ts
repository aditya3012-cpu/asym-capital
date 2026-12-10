import type { Chain } from "../types";
import { atmStrike } from "../analytics/oi";
import { atmIV } from "../analytics/vol";
import { black76Price, daysToExpiry, yearsToExpiry } from "../pricing/black76";
import type { Instrument, Leg, Side } from "./types";

export type View = "Bullish" | "Bearish" | "Neutral" | "Volatile";

export interface Template {
  id: string;
  name: string;
  view: View;
  description: string;
  /** offsets in strike steps relative to ATM; instrument & side */
  build: (ctx: TemplateCtx) => Omit<Leg, "id" | "price" | "iv">[];
}

export interface TemplateCtx {
  atm: number;
  /** strike unit used for spacing: max(exchange step, ~½σ expected move rounded to step) */
  step: number;
  expiry: string;
  nextExpiry?: string;
}

const L = (instrument: Instrument, side: Side, strike: number, expiry: string, lots = 1): Omit<Leg, "id" | "price" | "iv"> => ({
  instrument, side, strike, expiry, lots,
});

export const TEMPLATES: Template[] = [
  { id: "long-call", name: "Long Call", view: "Bullish", description: "Buy ATM call. Unlimited upside, premium at risk.", build: ({ atm, expiry }) => [L("CE", "BUY", atm, expiry)] },
  { id: "long-put", name: "Long Put", view: "Bearish", description: "Buy ATM put.", build: ({ atm, expiry }) => [L("PE", "BUY", atm, expiry)] },
  { id: "short-put", name: "Short Put", view: "Bullish", description: "Sell OTM put, collect premium.", build: ({ atm, step, expiry }) => [L("PE", "SELL", atm - 2 * step, expiry)] },
  { id: "short-call", name: "Short Call", view: "Bearish", description: "Sell OTM call, collect premium.", build: ({ atm, step, expiry }) => [L("CE", "SELL", atm + 2 * step, expiry)] },
  { id: "bull-call-spread", name: "Bull Call Spread", view: "Bullish", description: "Buy ATM call, sell OTM call. Defined risk debit.", build: ({ atm, step, expiry }) => [L("CE", "BUY", atm, expiry), L("CE", "SELL", atm + 2 * step, expiry)] },
  { id: "bull-put-spread", name: "Bull Put Spread", view: "Bullish", description: "Sell OTM put, buy further OTM put. Credit.", build: ({ atm, step, expiry }) => [L("PE", "SELL", atm - step, expiry), L("PE", "BUY", atm - 3 * step, expiry)] },
  { id: "bear-put-spread", name: "Bear Put Spread", view: "Bearish", description: "Buy ATM put, sell OTM put. Debit.", build: ({ atm, step, expiry }) => [L("PE", "BUY", atm, expiry), L("PE", "SELL", atm - 2 * step, expiry)] },
  { id: "bear-call-spread", name: "Bear Call Spread", view: "Bearish", description: "Sell OTM call, buy further OTM call. Credit.", build: ({ atm, step, expiry }) => [L("CE", "SELL", atm + step, expiry), L("CE", "BUY", atm + 3 * step, expiry)] },
  { id: "long-straddle", name: "Long Straddle", view: "Volatile", description: "Buy ATM call and put.", build: ({ atm, expiry }) => [L("CE", "BUY", atm, expiry), L("PE", "BUY", atm, expiry)] },
  { id: "short-straddle", name: "Short Straddle", view: "Neutral", description: "Sell ATM call and put. Max theta, unlimited risk.", build: ({ atm, expiry }) => [L("CE", "SELL", atm, expiry), L("PE", "SELL", atm, expiry)] },
  { id: "long-strangle", name: "Long Strangle", view: "Volatile", description: "Buy OTM call and OTM put.", build: ({ atm, step, expiry }) => [L("CE", "BUY", atm + 2 * step, expiry), L("PE", "BUY", atm - 2 * step, expiry)] },
  { id: "short-strangle", name: "Short Strangle", view: "Neutral", description: "Sell OTM call and OTM put.", build: ({ atm, step, expiry }) => [L("CE", "SELL", atm + 3 * step, expiry), L("PE", "SELL", atm - 3 * step, expiry)] },
  { id: "iron-condor", name: "Iron Condor", view: "Neutral", description: "Short strangle with wings. Defined risk credit.", build: ({ atm, step, expiry }) => [L("PE", "BUY", atm - 5 * step, expiry), L("PE", "SELL", atm - 3 * step, expiry), L("CE", "SELL", atm + 3 * step, expiry), L("CE", "BUY", atm + 5 * step, expiry)] },
  { id: "iron-fly", name: "Iron Butterfly", view: "Neutral", description: "Short straddle with wings.", build: ({ atm, step, expiry }) => [L("PE", "BUY", atm - 3 * step, expiry), L("PE", "SELL", atm, expiry), L("CE", "SELL", atm, expiry), L("CE", "BUY", atm + 3 * step, expiry)] },
  { id: "call-butterfly", name: "Long Call Butterfly", view: "Neutral", description: "Buy 1 ITM, sell 2 ATM, buy 1 OTM call.", build: ({ atm, step, expiry }) => [L("CE", "BUY", atm - 2 * step, expiry), L("CE", "SELL", atm, expiry, 2), L("CE", "BUY", atm + 2 * step, expiry)] },
  { id: "put-butterfly", name: "Long Put Butterfly", view: "Neutral", description: "Buy 1 OTM, sell 2 ATM, buy 1 ITM put.", build: ({ atm, step, expiry }) => [L("PE", "BUY", atm - 2 * step, expiry), L("PE", "SELL", atm, expiry, 2), L("PE", "BUY", atm + 2 * step, expiry)] },
  { id: "call-ratio-backspread", name: "Call Ratio Backspread", view: "Volatile", description: "Sell 1 ATM call, buy 2 OTM calls.", build: ({ atm, step, expiry }) => [L("CE", "SELL", atm, expiry), L("CE", "BUY", atm + 2 * step, expiry, 2)] },
  { id: "put-ratio-backspread", name: "Put Ratio Backspread", view: "Volatile", description: "Sell 1 ATM put, buy 2 OTM puts.", build: ({ atm, step, expiry }) => [L("PE", "SELL", atm, expiry), L("PE", "BUY", atm - 2 * step, expiry, 2)] },
  { id: "call-ratio-spread", name: "Call Ratio Spread", view: "Neutral", description: "Buy 1 ATM call, sell 2 OTM calls.", build: ({ atm, step, expiry }) => [L("CE", "BUY", atm, expiry), L("CE", "SELL", atm + 2 * step, expiry, 2)] },
  { id: "jade-lizard", name: "Jade Lizard", view: "Bullish", description: "Short put + short call spread; no upside risk if credit > call spread width.", build: ({ atm, step, expiry }) => [L("PE", "SELL", atm - 2 * step, expiry), L("CE", "SELL", atm + 2 * step, expiry), L("CE", "BUY", atm + 3 * step, expiry)] },
  { id: "calendar-call", name: "Call Calendar", view: "Neutral", description: "Sell near-expiry ATM call, buy next-expiry ATM call.", build: ({ atm, expiry, nextExpiry }) => [L("CE", "SELL", atm, expiry), L("CE", "BUY", atm, nextExpiry ?? expiry)] },
  { id: "calendar-put", name: "Put Calendar", view: "Neutral", description: "Sell near-expiry ATM put, buy next-expiry ATM put.", build: ({ atm, expiry, nextExpiry }) => [L("PE", "SELL", atm, expiry), L("PE", "BUY", atm, nextExpiry ?? expiry)] },
  { id: "diagonal-call", name: "Call Diagonal", view: "Bullish", description: "Buy next-expiry ITM call, sell near-expiry OTM call.", build: ({ atm, step, expiry, nextExpiry }) => [L("CE", "BUY", atm - step, nextExpiry ?? expiry), L("CE", "SELL", atm + step, expiry)] },
  { id: "long-fut", name: "Long Futures", view: "Bullish", description: "Buy one futures lot.", build: ({ atm, expiry }) => [L("FUT", "BUY", atm, expiry)] },
  { id: "short-fut", name: "Short Futures", view: "Bearish", description: "Sell one futures lot.", build: ({ atm, expiry }) => [L("FUT", "SELL", atm, expiry)] },
  { id: "covered-call", name: "Covered Call (Fut)", view: "Bullish", description: "Long futures + short OTM call.", build: ({ atm, step, expiry }) => [L("FUT", "BUY", atm, expiry), L("CE", "SELL", atm + 2 * step, expiry)] },
  { id: "protective-put", name: "Protective Put (Fut)", view: "Bullish", description: "Long futures + long OTM put.", build: ({ atm, step, expiry }) => [L("FUT", "BUY", atm, expiry), L("PE", "BUY", atm - 2 * step, expiry)] },
  { id: "collar", name: "Collar (Fut)", view: "Bullish", description: "Long futures, long put, short call.", build: ({ atm, step, expiry }) => [L("FUT", "BUY", atm, expiry), L("PE", "BUY", atm - 2 * step, expiry), L("CE", "SELL", atm + 2 * step, expiry)] },
  { id: "strip", name: "Strip", view: "Volatile", description: "1 ATM call + 2 ATM puts (bearish-vol).", build: ({ atm, expiry }) => [L("CE", "BUY", atm, expiry), L("PE", "BUY", atm, expiry, 2)] },
  { id: "strap", name: "Strap", view: "Volatile", description: "2 ATM calls + 1 ATM put (bullish-vol).", build: ({ atm, expiry }) => [L("CE", "BUY", atm, expiry, 2), L("PE", "BUY", atm, expiry)] },
];

export function strikeStep(chain: Chain): number {
  const ks = chain.rows.map((r) => r.strike).sort((a, b) => a - b);
  const diffs: number[] = [];
  for (let i = 1; i < ks.length; i++) diffs.push(ks[i] - ks[i - 1]);
  diffs.sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)] || 50;
}

let legCounter = 0;
export function newLegId(): string {
  legCounter += 1;
  return `leg-${Date.now().toString(36)}-${legCounter}`;
}

/** Fill template legs with prices/IV from the chain (futures legs priced at chain.futures ?? spot). */
/** Spacing unit: half of the 1σ expected move to expiry, rounded to the exchange strike step (min 1 step). */
export function spacingUnit(chain: Chain): number {
  const step = strikeStep(chain);
  const iv = atmIV(chain);
  const days = daysToExpiry(chain.expiry);
  if (!isFinite(iv) || iv <= 0) return step;
  const sd = chain.spot * (iv / 100) * Math.sqrt(Math.max(days, 0.5) / 365);
  const unit = Math.round((0.5 * sd) / step) * step;
  return Math.max(step, unit);
}

export function instantiateTemplate(t: Template, chain: Chain, nextExpiry?: string): Leg[] {
  const ref = chain.futures ?? chain.spot;
  const atm = atmStrike(chain.rows, ref);
  const step = spacingUnit(chain);
  const legs = t.build({ atm, step, expiry: chain.expiry, nextExpiry });
  const strikes = chain.rows.map((r) => r.strike);
  const nearest = (k: number) => strikes.reduce((b, x) => (Math.abs(x - k) < Math.abs(b - k) ? x : b), strikes[0]);
  return legs.map((l) => fillLegFromChain({ ...l, id: newLegId(), price: 0, iv: 0, strike: l.instrument === "FUT" ? l.strike : nearest(l.strike) }, chain));
}

/** Look up price/IV for a leg from the chain; if the leg's expiry is a different one, approximate with chain data. */
export function fillLegFromChain(l: Leg, chain: Chain): Leg {
  if (l.instrument === "FUT") return { ...l, price: chain.futures ?? chain.spot, iv: 0, strike: chain.futures ?? chain.spot };
  const row = chain.rows.find((r) => r.strike === l.strike);
  const q = row?.[l.instrument];
  if (!q) return l;
  const iv = q.ivCalc && q.ivCalc > 0 ? q.ivCalc : q.iv > 0 ? q.iv : 15;
  // Leg on another expiry than the loaded chain: theoretical Black-76 price at that expiry with this strike's IV.
  if (l.expiry !== chain.expiry) {
    const T = yearsToExpiry(l.expiry);
    const F = chain.spot * Math.exp(0.065 * T);
    const px = black76Price(l.instrument, F, l.strike, T, 0.065, iv / 100);
    return { ...l, price: Math.round(px * 20) / 20, iv };
  }
  return { ...l, price: q.ltp, iv };
}
