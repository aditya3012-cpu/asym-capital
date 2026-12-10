// Model-consistent sample data for when NSE is unreachable (sandbox, datacentre IP, market closed, bot check).
// Everything is derived from Black-76 with a realistic smile, so Greeks/IV/payoffs behave like the real thing.
import type { BanListSnapshot, Chain, ChainRow, FiiDiiSnapshot, FnoStock, FnoUniverse, FuturesContract, FuturesLadder, IndexQuote, IndicesSnapshot } from "@/lib/types";
import { black76Price, yearsToExpiry } from "@/lib/pricing/black76";
import { classifyBuildup } from "@/lib/analytics/oi";
import { DEFAULT_LOTS, INDEX_SYMBOLS, SECTORS, generateExpiries, lotSizeFor } from "../contracts";
import { sumTotals } from "../nse/adapters";

const RATE = 0.065;

const BASE_LEVELS: Record<string, { spot: number; iv: number; step: number }> = {
  NIFTY: { spot: 26480, iv: 12.5, step: 50 },
  BANKNIFTY: { spot: 60850, iv: 15.5, step: 100 },
  FINNIFTY: { spot: 28250, iv: 14, step: 50 },
  MIDCPNIFTY: { spot: 13950, iv: 18, step: 25 },
  NIFTYNXT50: { spot: 70600, iv: 17, step: 100 },
  RELIANCE: { spot: 1485, iv: 22, step: 10 },
  HDFCBANK: { spot: 1012, iv: 20, step: 10 },
  ICICIBANK: { spot: 1388, iv: 19, step: 10 },
  INFY: { spot: 1542, iv: 24, step: 20 },
  TCS: { spot: 3120, iv: 21, step: 20 },
  SBIN: { spot: 942, iv: 25, step: 10 },
  AXISBANK: { spot: 1198, iv: 23, step: 10 },
  KOTAKBANK: { spot: 2065, iv: 21, step: 20 },
  ITC: { spot: 418, iv: 17, step: 5 },
  LT: { spot: 3920, iv: 22, step: 20 },
  BAJFINANCE: { spot: 1040, iv: 27, step: 10 },
  MARUTI: { spot: 15850, iv: 24, step: 100 },
  TATAMOTORS: { spot: 712, iv: 30, step: 5 },
  TATASTEEL: { spot: 178, iv: 29, step: 1 },
  HINDUNILVR: { spot: 2480, iv: 18, step: 20 },
  BHARTIARTL: { spot: 2010, iv: 21, step: 20 },
  ADANIENT: { spot: 2480, iv: 34, step: 20 },
  SUNPHARMA: { spot: 1690, iv: 20, step: 10 },
  WIPRO: { spot: 262, iv: 26, step: 2.5 },
  HCLTECH: { spot: 1590, iv: 23, step: 10 },
  ONGC: { spot: 258, iv: 26, step: 2.5 },
  NTPC: { spot: 348, iv: 20, step: 2.5 },
  POWERGRID: { spot: 292, iv: 19, step: 2.5 },
  COALINDIA: { spot: 402, iv: 24, step: 5 },
  JSWSTEEL: { spot: 1120, iv: 28, step: 10 },
  TITAN: { spot: 3680, iv: 23, step: 20 },
  ULTRACEMCO: { spot: 12150, iv: 21, step: 100 },
  ASIANPAINT: { spot: 2520, iv: 20, step: 20 },
  DRREDDY: { spot: 1282, iv: 22, step: 10 },
  CIPLA: { spot: 1545, iv: 21, step: 10 },
  BAJAJFINSV: { spot: 2095, iv: 24, step: 20 },
  HINDALCO: { spot: 812, iv: 30, step: 5 },
  TECHM: { spot: 1510, iv: 25, step: 10 },
  INDUSINDBK: { spot: 812, iv: 33, step: 5 },
  GRASIM: { spot: 2890, iv: 22, step: 20 },
  DLF: { spot: 745, iv: 31, step: 5 },
  VEDL: { spot: 512, iv: 32, step: 5 },
};

export const SAMPLE_SYMBOLS = Object.keys(BASE_LEVELS);

// Deterministic PRNG (mulberry32)
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function dayKey(d = new Date()) {
  return `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`;
}
function bucketKey(d = new Date(), minutes = 3) {
  return Math.floor(d.getTime() / (minutes * 60_000));
}

/** Spot with a slow intraday drift so refreshes show movement. */
function sampleSpot(symbol: string, now = new Date()) {
  const base = BASE_LEVELS[symbol] ?? { spot: 1000, iv: 25, step: 10 };
  const r = rng(hash(symbol + dayKey(now)));
  const dayMove = (r() - 0.5) * 0.02; // ±1% day move
  const t = bucketKey(now, 1) % 1440;
  const intraday = Math.sin(t / 37) * 0.0025 + Math.sin(t / 11) * 0.001;
  const spot = base.spot * (1 + dayMove + intraday);
  const prevClose = base.spot;
  return { spot: round2(spot), prevClose, base };
}

export function sampleExpiries(symbol: string, now = new Date()) {
  return generateExpiries(symbol, now, INDEX_SYMBOLS.includes(symbol) && symbol === "NIFTY" ? 6 : 3);
}

export function sampleChain(symbol: string, expiry?: string, now = new Date()): Chain {
  const sym = symbol.toUpperCase();
  const isIndex = INDEX_SYMBOLS.includes(sym);
  const { spot, base } = sampleSpot(sym, now);
  const expiries = sampleExpiries(sym, now);
  const exp = expiry && expiries.includes(expiry) ? expiry : expiries[0];
  const T = Math.max(yearsToExpiry(exp, now), 1 / 365 / 24);
  const F = spot * Math.exp(RATE * T);
  const step = base.step;
  const atm = Math.round(F / step) * step;
  const nStrikes = isIndex ? 24 : 12;
  const r = rng(hash(sym + exp + dayKey(now)));
  const rr = rng(hash(sym + exp + bucketKey(now, 3)));
  const atmIv = base.iv * (1 + (r() - 0.5) * 0.15) * (T < 7 / 365 ? 1.1 : 1);
  const rows: ChainRow[] = [];
  for (let i = -nStrikes; i <= nStrikes; i++) {
    const K = atm + i * step;
    const m = Math.log(K / F) / Math.sqrt(T); // moneyness
    // smile: puts richer, calls slightly richer far OTM
    const skew = m < 0 ? 0.32 * Math.abs(m) * 100 + 0.08 * m * m * 100 : 0.08 * m * 100 + 0.06 * m * m * 100;
    const iv = Math.max(atmIv + skew * (atmIv / 15) + (r() - 0.5) * 0.6, 5);
    const sigma = iv / 100;
    const ce = black76Price("CE", F, K, T, RATE, sigma);
    const pe = black76Price("PE", F, K, T, RATE, sigma);
    const dist = Math.abs(i);
    const round = K % (step * 10) === 0 ? 1.8 : K % (step * 5) === 0 ? 1.3 : 1;
    const shape = Math.exp(-(dist * dist) / (2 * 7 * 7));
    const ceOI = Math.round((isIndex ? 2.4e6 : 1.2e5) * shape * round * (i >= 0 ? 1.4 : 0.5) * (0.6 + 0.8 * r()));
    const peOI = Math.round((isIndex ? 2.6e6 : 1.3e5) * shape * round * (i <= 0 ? 1.4 : 0.5) * (0.6 + 0.8 * r()));
    const ceChg = Math.round(ceOI * ((rr() - 0.45) * 0.25));
    const peChg = Math.round(peOI * ((rr() - 0.4) * 0.25));
    const ceMove = (rr() - 0.5) * 0.3 * ce + (spot - base.spot) * 0.5 * Math.max(0, 1 - Math.abs(m));
    const peMove = (rr() - 0.5) * 0.3 * pe - (spot - base.spot) * 0.5 * Math.max(0, 1 - Math.abs(m));
    const tick = K >= 1000 ? 0.05 : 0.05;
    const mk = (type: "CE" | "PE", px: number, chg: number, oi: number, oic: number) => {
      const ltp = Math.max(Math.round(px / tick) * tick, tick);
      const prev = Math.max(ltp - chg, tick);
      return {
        strike: K,
        type,
        expiry: exp,
        ltp: round2(ltp),
        change: round2(ltp - prev),
        pctChange: round2(((ltp - prev) / prev) * 100),
        iv: round2(iv),
        oi,
        oiChange: oic,
        volume: Math.round(oi * (0.15 + 0.5 * rr())),
        bid: round2(ltp - tick * (1 + Math.floor(rr() * 3))),
        ask: round2(ltp + tick * (1 + Math.floor(rr() * 3))),
      };
    };
    rows.push({ strike: K, CE: mk("CE", ce, ceMove, ceOI, ceChg), PE: mk("PE", pe, peMove, peOI, peChg) });
  }
  const fut = round2(F * (1 + (r() - 0.5) * 0.0006));
  return {
    symbol: sym,
    isIndex,
    expiry: exp,
    expiries,
    spot,
    futures: fut,
    lotSize: lotSizeFor(sym),
    asOf: now.toISOString(),
    source: "sample",
    rows,
    totals: sumTotals(rows),
  };
}

export function sampleFutures(symbol: string, now = new Date()): FuturesLadder {
  const sym = symbol.toUpperCase();
  const { spot, prevClose } = sampleSpot(sym, now);
  const monthly = generateExpiries(sym === "NIFTY" ? "BANKNIFTY" : sym, now, 3); // last-Tuesday months
  const r = rng(hash(sym + "fut" + dayKey(now)));
  const rr = rng(hash(sym + "fut" + bucketKey(now, 3)));
  const contracts: FuturesContract[] = monthly.map((e, i) => {
    const T = yearsToExpiry(e, now);
    const ltp = round2(spot * Math.exp((RATE - 0.012) * T) * (1 + (r() - 0.5) * 0.0008));
    const prev = round2(prevClose * Math.exp((RATE - 0.012) * (T + 1 / 365)));
    const oi = Math.round((sym === "NIFTY" ? 1.4e7 : sym === "BANKNIFTY" ? 2.2e6 : 3e6) * [1, 0.18, 0.03][i] * (0.9 + 0.2 * r()));
    const oiChange = Math.round(oi * ((rr() - 0.45) * 0.08) * (i === 1 ? 3 : 1));
    return { symbol: sym, expiry: e, ltp, change: round2(ltp - prev), pctChange: round2(((ltp - prev) / prev) * 100), prevClose: prev, oi, oiChange, volume: Math.round(oi * (0.2 + 0.4 * rr())) };
  });
  return { symbol: sym, spot, asOf: now.toISOString(), source: "sample", contracts };
}

export function sampleIndices(now = new Date()): IndicesSnapshot {
  const mk = (name: string, symbol: string): IndexQuote => {
    const { spot, prevClose } = sampleSpot(symbol, now);
    const r = rng(hash(symbol + "idx" + dayKey(now)));
    const hi = Math.max(spot, prevClose) * (1 + r() * 0.004);
    const lo = Math.min(spot, prevClose) * (1 - r() * 0.004);
    return { name, symbol, last: spot, change: round2(spot - prevClose), pctChange: round2(((spot - prevClose) / prevClose) * 100), open: round2(prevClose * (1 + (r() - 0.5) * 0.004)), high: round2(hi), low: round2(lo), prevClose, advances: Math.round(20 + r() * 25), declines: Math.round(10 + r() * 20), unchanged: 1 };
  };
  const indices = [mk("NIFTY 50", "NIFTY"), mk("NIFTY BANK", "BANKNIFTY"), mk("NIFTY FINANCIAL SERVICES", "FINNIFTY"), mk("NIFTY MIDCAP SELECT", "MIDCPNIFTY"), mk("NIFTY NEXT 50", "NIFTYNXT50")];
  const sectorLevels: [string, string, number][] = [["NIFTY IT", "NIFTYIT", 37800], ["NIFTY AUTO", "NIFTYAUTO", 27100], ["NIFTY PHARMA", "NIFTYPHARMA", 22900], ["NIFTY METAL", "NIFTYMETAL", 10350], ["NIFTY FMCG", "NIFTYFMCG", 56200], ["NIFTY REALTY", "NIFTYREALTY", 910], ["NIFTY ENERGY", "NIFTYENERGY", 35600], ["NIFTY PSU BANK", "NIFTYPSUBANK", 7450]];
  for (const [name, symbol, lvl] of sectorLevels) {
    const r = rng(hash(symbol + dayKey(now)));
    const pct = (r() - 0.5) * 2.4;
    const last = round2(lvl * (1 + pct / 100));
    indices.push({ name, symbol, last, change: round2(last - lvl), pctChange: round2(pct), open: lvl, high: round2(Math.max(lvl, last) * 1.003), low: round2(Math.min(lvl, last) * 0.997), prevClose: lvl });
  }
  const r = rng(hash("VIX" + dayKey(now)));
  const vixPrev = 12.8 + (r() - 0.5) * 3;
  const vix = vixPrev * (1 - (indices[0].pctChange / 100) * 4 + (r() - 0.5) * 0.02);
  return {
    asOf: now.toISOString(),
    source: "sample",
    indices,
    vix: { name: "INDIA VIX", symbol: "INDIAVIX", last: round2(vix), change: round2(vix - vixPrev), pctChange: round2(((vix - vixPrev) / vixPrev) * 100), open: round2(vixPrev), high: round2(Math.max(vix, vixPrev) * 1.02), low: round2(Math.min(vix, vixPrev) * 0.98), prevClose: round2(vixPrev) },
  };
}

export function sampleUniverse(now = new Date()): FnoUniverse {
  const stocks: FnoStock[] = [];
  const counts = { "Long Buildup": 0, "Short Buildup": 0, "Short Covering": 0, "Long Unwinding": 0, Neutral: 0 } as FnoUniverse["buildupCounts"];
  let adv = 0, dec = 0, unch = 0;
  for (const sym of Object.keys(DEFAULT_LOTS)) {
    if (INDEX_SYMBOLS.includes(sym)) continue;
    const { spot, prevClose } = sampleSpot(sym, now);
    const r = rng(hash(sym + "uni" + bucketKey(now, 3)));
    const pct = round2(((spot - prevClose) / prevClose) * 100);
    const oiPct = round2((r() - 0.45) * 8);
    const b = classifyBuildup(pct, oiPct);
    counts[b]++;
    if (pct > 0) adv++; else if (pct < 0) dec++; else unch++;
    stocks.push({ symbol: sym, last: spot, pctChange: pct, futPrice: round2(spot * 1.004), futPctChange: pct, oi: Math.round(2e6 + r() * 2e7), oiPctChange: oiPct, buildup: b, sector: SECTORS[sym] ?? "Other" });
  }
  return { asOf: now.toISOString(), source: "sample", stocks, advances: adv, declines: dec, unchanged: unch, buildupCounts: counts };
}

export function sampleFiiDii(now = new Date()): FiiDiiSnapshot {
  const rows: FiiDiiSnapshot["rows"] = [];
  for (let i = 0; i < 10; i++) {
    const d = new Date(now.getTime() - i * 86400000);
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
    const r = rng(hash("fii" + dayKey(d)));
    const date = `${String(d.getUTCDate()).padStart(2, "0")}-${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][d.getUTCMonth()]}-${d.getUTCFullYear()}`;
    const fb = 12000 + r() * 8000, fs = 12000 + r() * 8000;
    const db = 11000 + r() * 7000, ds = 9000 + r() * 7000;
    rows.push({ date, category: "FII/FPI", buyValue: round2(fb), sellValue: round2(fs), netValue: round2(fb - fs) });
    rows.push({ date, category: "DII", buyValue: round2(db), sellValue: round2(ds), netValue: round2(db - ds) });
  }
  return { asOf: now.toISOString(), source: "sample", rows };
}

export function sampleBanList(now = new Date()): BanListSnapshot {
  const r = rng(hash("ban" + dayKey(now)));
  const pool = ["INDUSINDBK", "VEDL", "DLF", "ADANIENT", "TATASTEEL"];
  return { asOf: now.toISOString(), source: "sample", symbols: pool.filter(() => r() < 0.35) };
}

function round2(x: number) {
  return Math.round(x * 100) / 100;
}
