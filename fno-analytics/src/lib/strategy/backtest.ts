import { bsmPrice } from "../pricing/bsm";
import { formatExpiry, yearsToExpiry } from "../pricing/black76";
import { DEFAULT_CHARGE_RATES, strategyCharges } from "../charges";
import { estimateMargin } from "../margin/span";
import { activeLegs, legSign, legValueAt, pnlAtExpiry, pnlAtTarget, payoffExtremes } from "./payoff";
import type { Template } from "./templates";
import type { Leg, Strategy, WhatIf } from "./types";

/**
 * Model-priced backtest over a daily spot / ATM-IV series (the server's recorded history).
 *
 * Each trade opens at a session close with the template's strikes centred on that close, prices every
 * leg with Black-Scholes at that day's ATM IV (flat smile, mid prices), revalues it each session with
 * that session's spot and ATM IV, and settles at intrinsic on the first session on or after the
 * synthetic expiry. There is no bid-ask, no skew and no early assignment, so read the results as how a
 * structure behaves across the recorded path, not as achievable fills.
 */
export interface BacktestPoint { date: string; spot: number; atmIv: number }

export interface BacktestParams {
  template: Template;
  /** Calendar days from entry to expiry. */
  dte: number;
  /** Strike spacing multiplier, as in the optimizer (½× … 2× of half the expected move). */
  width: number;
  lotSize: number;
  strikeStep: number;
  isIndex: boolean;
  ratePct: number;
  /** Close a credit trade when it has made this share of its max profit (%). 0 or undefined: hold. */
  takeProfitPct?: number;
  /** Close a credit trade when the loss reaches this multiple of the credit. 0 or undefined: hold. */
  stopMultiple?: number;
  /** Sessions between entries when no trade is open ("back-to-back" = 0). */
  gapSessions?: number;
  brokeragePerOrder?: number;
}

export interface BacktestTrade {
  entryDate: string;
  exitDate: string;
  expiry: string;
  entrySpot: number;
  exitSpot: number;
  entryIv: number;
  legs: Leg[];
  reason: "expiry" | "target" | "stop";
  /** Net premium at entry: + credit, − debit (₹). */
  premium: number;
  grossPnl: number;
  charges: number;
  pnl: number;
  margin: number;
  maxLoss: number | "Unlimited";
}

export interface BacktestResult {
  trades: BacktestTrade[];
  equity: { date: string; equity: number; drawdown: number }[];
  stats: {
    trades: number;
    winRate: number;
    total: number;
    average: number;
    averageWin: number;
    averageLoss: number;
    profitFactor: number | null;
    maxDrawdown: number;
    worstTrade: number;
    bestTrade: number;
    averageMargin: number;
    returnOnMargin: number;
    /** Annualised mean/stdev of per-trade P&L, scaled by trades per year. */
    sharpe: number | null;
  };
  skipped: string | null;
}

const at1530 = (date: string) => new Date(`${date}T10:00:00Z`); // 15:30 IST, the app's expiry convention

export function runBacktest(series: BacktestPoint[], p: BacktestParams): BacktestResult {
  const empty = (why: string): BacktestResult => ({ trades: [], equity: [], stats: zeroStats(), skipped: why });
  if (p.template.multiExpiry) return empty("Calendars and diagonals need a second expiry's prices; the recorded history has one ATM IV per day.");
  const pts = series.filter((x) => x.spot > 0 && x.atmIv > 0).sort((a, b) => a.date.localeCompare(b.date));
  if (pts.length < 10) return empty("Not enough recorded sessions yet.");
  const r = p.ratePct / 100;
  const w0: WhatIf = { targetDays: 0, ivShift: 0, rate: p.ratePct };
  const trades: BacktestTrade[] = [];
  let i = 0;
  while (i < pts.length - 1) {
    const e = pts[i];
    const now = at1530(e.date);
    const expDate = new Date(now.getTime() + p.dte * 86400000);
    const expiry = formatExpiry(expDate);
    const settleIdx = pts.findIndex((x, j) => j > i && at1530(x.date).getTime() >= expDate.getTime());
    if (settleIdx < 0) break; // the series ends before this trade would expire
    const T = yearsToExpiry(expiry, now);
    const sigma = e.atmIv / 100;
    const sd = e.spot * sigma * Math.sqrt(Math.max(p.dte, 0.5) / 365);
    const unit = Math.max(p.strikeStep, Math.round((0.5 * sd * p.width) / p.strikeStep) * p.strikeStep);
    const atm = Math.round(e.spot / p.strikeStep) * p.strikeStep;
    const legs: Leg[] = p.template.build({ atm, step: unit, expiry, futExpiry: expiry }).map((l, k) => {
      const price = l.instrument === "FUT" ? e.spot * Math.exp(r * T) : bsmPrice(l.instrument, e.spot, l.strike, T, r, r, sigma);
      return { ...l, id: `bt-${i}-${k}`, price: Math.max(price, 0.05), iv: e.atmIv, strike: l.instrument === "FUT" ? e.spot * Math.exp(r * T) : l.strike };
    });
    const s: Strategy = { symbol: "BT", lotSize: p.lotSize, legs, carry: r };
    const premium = activeLegs(s).reduce((a, l) => a + (l.instrument === "FUT" ? 0 : -legSign(l) * l.lots * p.lotSize * l.price), 0);
    const ext = payoffExtremes(s, e.spot, w0, now);
    const margin = estimateMargin(s, e.spot, e.atmIv, p.isIndex, now, p.ratePct, r).total;

    let exitIdx = settleIdx, reason: BacktestTrade["reason"] = "expiry", gross = NaN;
    for (let j = i + 1; j < settleIdx; j++) {
      const d = pts[j];
      const w: WhatIf = { ...w0, ivShift: d.atmIv - e.atmIv };
      const mtm = pnlAtTarget(s, d.spot, at1530(d.date), w);
      if (premium > 0 && p.takeProfitPct && typeof ext.maxProfit === "number" && mtm >= (p.takeProfitPct / 100) * ext.maxProfit) { exitIdx = j; reason = "target"; gross = mtm; break; }
      if (premium > 0 && p.stopMultiple && mtm <= -p.stopMultiple * premium) { exitIdx = j; reason = "stop"; gross = mtm; break; }
    }
    const x = pts[exitIdx];
    const xNow = at1530(x.date);
    if (reason === "expiry") gross = pnlAtExpiry(s, x.spot, w0, xNow);
    const wx: WhatIf = { ...w0, ivShift: x.atmIv - e.atmIv };
    const exitValue = (l: Leg) => (reason === "expiry" && l.instrument !== "FUT" ? Math.max(l.instrument === "CE" ? x.spot - l.strike : l.strike - x.spot, 0) : legValueAt(l, x.spot, xNow, 0, wx, r));
    const ch = strategyCharges(legs, p.lotSize, exitValue, { ...DEFAULT_CHARGE_RATES, brokeragePerOrder: p.brokeragePerOrder ?? DEFAULT_CHARGE_RATES.brokeragePerOrder }).roundTrip.total;
    trades.push({ entryDate: e.date, exitDate: x.date, expiry, entrySpot: e.spot, exitSpot: x.spot, entryIv: e.atmIv, legs, reason, premium, grossPnl: gross, charges: ch, pnl: gross - ch, margin, maxLoss: ext.maxLoss });
    // Re-enter on the exit close (or after a gap); exitIdx > i, so the loop always advances.
    i = exitIdx + Math.max(0, p.gapSessions ?? 0);
  }
  return { trades, ...summarise(trades, p.dte), skipped: trades.length ? null : "No trade completed inside the recorded period; try a shorter time to expiry." };
}

function zeroStats(): BacktestResult["stats"] {
  return { trades: 0, winRate: NaN, total: 0, average: NaN, averageWin: NaN, averageLoss: NaN, profitFactor: null, maxDrawdown: 0, worstTrade: NaN, bestTrade: NaN, averageMargin: NaN, returnOnMargin: NaN, sharpe: null };
}

function summarise(trades: BacktestTrade[], dte: number): Pick<BacktestResult, "equity" | "stats"> {
  if (!trades.length) return { equity: [], stats: zeroStats() };
  let eq = 0, peak = 0, maxDd = 0;
  const equity = trades.map((t) => {
    eq += t.pnl;
    peak = Math.max(peak, eq);
    maxDd = Math.max(maxDd, peak - eq);
    return { date: t.exitDate, equity: Math.round(eq), drawdown: Math.round(eq - peak) };
  });
  const pnl = trades.map((t) => t.pnl);
  const wins = pnl.filter((x) => x > 0), losses = pnl.filter((x) => x <= 0);
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  const mean = sum(pnl) / pnl.length;
  const sd = pnl.length > 1 ? Math.sqrt(sum(pnl.map((x) => (x - mean) ** 2)) / (pnl.length - 1)) : NaN;
  const perYear = 365 / Math.max(dte, 1);
  const avgMargin = sum(trades.map((t) => t.margin)) / trades.length;
  return {
    equity,
    stats: {
      trades: trades.length,
      winRate: (wins.length / trades.length) * 100,
      total: sum(pnl),
      average: mean,
      averageWin: wins.length ? sum(wins) / wins.length : NaN,
      averageLoss: losses.length ? sum(losses) / losses.length : NaN,
      profitFactor: losses.length && sum(losses) < 0 ? sum(wins) / -sum(losses) : null,
      maxDrawdown: maxDd,
      worstTrade: Math.min(...pnl),
      bestTrade: Math.max(...pnl),
      averageMargin: avgMargin,
      returnOnMargin: avgMargin > 0 ? (mean / avgMargin) * 100 : NaN,
      sharpe: isFinite(sd) && sd > 0 ? (mean / sd) * Math.sqrt(perYear) : null,
    },
  };
}
