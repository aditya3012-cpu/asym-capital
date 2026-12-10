// Statutory and broker charges for NSE F&O orders.
//
// Rates as of December 2026 (STT revised by the Finance Act 2026, effective 1 April 2026).
// Every rate is a parameter so a user can match their broker's contract note.
//   STT              options: 0.15% of premium on the sell side; futures: 0.05% of value, sell side
//   Exchange txn     NSE options 0.03503% of premium; futures 0.00173% of value (both sides)
//   SEBI turnover    ₹10 per crore of turnover (both sides)
//   Stamp duty       options 0.003% of premium; futures 0.002% of value (buy side only)
//   GST              18% on brokerage + exchange transaction + SEBI fees
//   Brokerage        flat ₹20 per executed order by default (discount-broker norm)

import type { Leg } from "./strategy/types";

export interface ChargeRates {
  brokeragePerOrder: number;
  sttOptionsSell: number;
  sttFuturesSell: number;
  txnOptions: number;
  txnFutures: number;
  sebiPerCrore: number;
  stampOptionsBuy: number;
  stampFuturesBuy: number;
  gst: number;
}

export const DEFAULT_CHARGE_RATES: ChargeRates = {
  brokeragePerOrder: 20,
  sttOptionsSell: 0.0015,
  sttFuturesSell: 0.0005,
  txnOptions: 0.0003503,
  txnFutures: 0.0000173,
  sebiPerCrore: 10,
  stampOptionsBuy: 0.00003,
  stampFuturesBuy: 0.00002,
  gst: 0.18,
};

export interface ChargeBreakdown {
  brokerage: number;
  stt: number;
  exchange: number;
  sebi: number;
  stamp: number;
  gst: number;
  total: number;
  turnover: number;
}

const zero = (): ChargeBreakdown => ({ brokerage: 0, stt: 0, exchange: 0, sebi: 0, stamp: 0, gst: 0, total: 0, turnover: 0 });

/** Charges for one order: `side` at `price` per unit for `qty` units. */
export function orderCharges(instrument: Leg["instrument"], side: Leg["side"], price: number, qty: number, rates: ChargeRates = DEFAULT_CHARGE_RATES): ChargeBreakdown {
  const out = zero();
  const value = Math.max(price, 0) * Math.max(qty, 0);
  if (value <= 0) return out;
  const isOpt = instrument !== "FUT";
  out.turnover = value;
  out.brokerage = rates.brokeragePerOrder;
  out.stt = side === "SELL" ? value * (isOpt ? rates.sttOptionsSell : rates.sttFuturesSell) : 0;
  out.exchange = value * (isOpt ? rates.txnOptions : rates.txnFutures);
  out.sebi = (value / 1e7) * rates.sebiPerCrore;
  out.stamp = side === "BUY" ? value * (isOpt ? rates.stampOptionsBuy : rates.stampFuturesBuy) : 0;
  out.gst = (out.brokerage + out.exchange + out.sebi) * rates.gst;
  out.total = out.brokerage + out.stt + out.exchange + out.sebi + out.stamp + out.gst;
  return out;
}

function add(a: ChargeBreakdown, b: ChargeBreakdown): ChargeBreakdown {
  const o = zero();
  for (const k of Object.keys(o) as (keyof ChargeBreakdown)[]) o[k] = a[k] + b[k];
  return o;
}

/**
 * Entry charges for the legs at their entry prices, and an estimated round trip that also closes
 * every leg at `exitPrice(leg)` (pass the current theoretical value or the expected exit).
 */
export function strategyCharges(legs: Leg[], lotSize: number, exitPrice?: (l: Leg) => number, rates: ChargeRates = DEFAULT_CHARGE_RATES) {
  let entry = zero(), exit = zero();
  for (const l of legs) {
    if (l.disabled || l.lots <= 0) continue;
    const qty = l.lots * lotSize;
    entry = add(entry, orderCharges(l.instrument, l.side, l.price, qty, rates));
    if (exitPrice) exit = add(exit, orderCharges(l.instrument, l.side === "BUY" ? "SELL" : "BUY", exitPrice(l), qty, rates));
  }
  return { entry, exit, roundTrip: add(entry, exit) };
}
