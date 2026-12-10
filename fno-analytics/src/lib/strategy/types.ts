export type Instrument = "CE" | "PE" | "FUT";
export type Side = "BUY" | "SELL";

export interface Leg {
  id: string;
  instrument: Instrument;
  side: Side;
  strike: number; // for FUT this holds the entry futures price (display only)
  expiry: string; // DD-Mon-YYYY
  lots: number;
  price: number; // entry price per unit
  iv: number; // % implied vol at entry (options only)
  /** Excluded legs stay in the editor but are ignored by every calculation. Defaults to enabled. */
  disabled?: boolean;
}

export interface Strategy {
  symbol: string;
  lotSize: number;
  legs: Leg[];
  name?: string;
  /**
   * Annualised continuous cost of carry implied by the market (b = ln(F/S)/T, decimal).
   * Used to turn a spot level into each leg's forward and to value futures before expiry.
   * Falls back to the what-if rate when absent.
   */
  carry?: number;
}

export interface WhatIf {
  targetDays: number; // days from now to evaluate (0 = today)
  ivShift: number; // vol points added to every leg's IV
  rate: number; // % annual (discounting)
  spotOverride?: number;
}

export interface PayoffPoint {
  spot: number;
  expiry: number; // P&L at (nearest) expiry
  target: number; // P&L on the target date
}

export interface PositionGreeks {
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  rho: number;
  vanna: number;
  volga: number;
  charm: number;
}

export interface StrategyMetrics {
  maxProfit: number | "Unlimited";
  maxLoss: number | "Unlimited";
  breakevens: number[];
  netPremium: number; // positive = credit received, negative = debit paid
  rewardRisk: number | null;
  pop: number; // probability of profit at expiry, % (lognormal at ATM IV)
  popSmile: number | null; // probability of profit at expiry under the smile-implied distribution, %
  probMaxProfit: number; // probability of finishing in the max-profit zone, %
  expectedValue: number; // E[P&L at expiry] under the lognormal model, rupees
  expectedValueSmile: number | null; // same under the smile-implied distribution, when a smile is available
  expectedMove1sd: number;
  greeks: PositionGreeks;
  margin: MarginEstimate;
  returnOnMargin: number | null; // max profit / margin, %
  currentPnl: number; // mark-to-model P&L right now vs entry
  daysToExpiry: number;
  singleExpiry: boolean; // payoff is exactly piecewise-linear (all option legs share one expiry)
}

export interface MarginEstimate {
  span: number;
  exposure: number;
  expiryDayElm: number; // part of `exposure` that comes from the expiry-day 2% on short index options
  premium: number; // net premium payable (long options)
  total: number;
  /** Margin with hedge benefit removed (each leg margined on its own), for comparison. */
  unhedged: number;
  note: string;
}
