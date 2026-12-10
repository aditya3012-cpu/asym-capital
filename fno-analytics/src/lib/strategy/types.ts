export type Instrument = "CE" | "PE" | "FUT";
export type Side = "BUY" | "SELL";

export interface Leg {
  id: string;
  instrument: Instrument;
  side: Side;
  strike: number; // ignored for FUT
  expiry: string; // DD-Mon-YYYY
  lots: number;
  price: number; // entry price per unit
  iv: number; // % implied vol at entry (options only)
}

export interface Strategy {
  symbol: string;
  lotSize: number;
  legs: Leg[];
  name?: string;
}

export interface WhatIf {
  targetDays: number; // days from now to evaluate (0 = today)
  ivShift: number; // vol points added to every leg's IV
  rate: number; // % annual
  spotOverride?: number;
}

export interface PayoffPoint {
  spot: number;
  expiry: number; // P&L at expiry
  target: number; // P&L on the target date
}

export interface StrategyMetrics {
  maxProfit: number | "Unlimited";
  maxLoss: number | "Unlimited";
  breakevens: number[];
  netPremium: number; // positive = credit received, negative = debit paid
  rewardRisk: number | null;
  pop: number; // probability of profit at expiry, %
  expectedMove1sd: number;
  greeks: { delta: number; gamma: number; theta: number; vega: number; rho: number };
  margin: MarginEstimate;
  returnOnMargin: number | null; // max profit / margin, %
  currentPnl: number; // mark-to-model P&L right now vs entry
  daysToExpiry: number;
}

export interface MarginEstimate {
  span: number;
  exposure: number;
  premium: number; // net premium payable (long options)
  total: number;
  note: string;
}
