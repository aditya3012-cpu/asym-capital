// Adapters: NSE JSON → app schema. Defensive parsing because NSE changes shapes without notice.
import { parseParticipantCsv, recentTradingDates, type ParticipantDay } from "@/lib/analytics/participants";
import type { BanListSnapshot, Chain, ChainRow, FiiDiiRow, FiiDiiSnapshot, FnoStock, FnoUniverse, FuturesContract, FuturesLadder, IndexQuote, IndicesSnapshot, OptionQuote, ParticipantOiSnapshot } from "@/lib/types";
import { nseGet, nseGetText } from "./client";
import { INDEX_SYMBOLS, lotSizeFor } from "../contracts";

type Any = Record<string, unknown>;
const num = (v: unknown): number => {
  if (typeof v === "number") return isFinite(v) ? v : 0;
  if (typeof v === "string") {
    const n = parseFloat(v.replace(/,/g, ""));
    return isFinite(n) ? n : 0;
  }
  return 0;
};

export function isIndexSymbol(symbol: string) {
  return INDEX_SYMBOLS.includes(symbol.toUpperCase());
}

export async function fetchExpiries(symbol: string): Promise<string[]> {
  const sym = symbol.toUpperCase();
  const data = await nseGet<Any>("option-chain-contract-info", { symbol: sym });
  const list = (data.expiryDates as string[] | undefined) ?? ((data.records as Any | undefined)?.expiryDates as string[] | undefined) ?? [];
  return list;
}

export async function fetchChain(symbol: string, expiry: string): Promise<Chain> {
  const sym = symbol.toUpperCase();
  const isIndex = isIndexSymbol(sym);
  const data = await nseGet<Any>("option-chain-v3", { type: isIndex ? "Indices" : "Equity", symbol: sym, expiry });
  const records = (data.records as Any | undefined) ?? data;
  const filtered = (data.filtered as Any | undefined) ?? records;
  const rawRows = ((filtered.data as Any[] | undefined) ?? (records.data as Any[] | undefined) ?? []).filter((r) => !r.expiryDate || String(r.expiryDate) === expiry);
  const expiries = (records.expiryDates as string[] | undefined) ?? [expiry];
  const firstCE = rawRows[0]?.["CE"] as Any | undefined;
  const spot = num(records.underlyingValue ?? filtered.underlyingValue ?? firstCE?.underlyingValue);

  const rows: ChainRow[] = rawRows.map((r) => {
    const strike = num(r.strikePrice);
    const row: ChainRow = { strike };
    for (const side of ["CE", "PE"] as const) {
      const q = r[side] as Any | undefined;
      if (q) row[side] = toQuote(q, side, strike, expiry);
    }
    return row;
  }).sort((a, b) => a.strike - b.strike);

  const totals = sumTotals(rows);
  return {
    symbol: sym,
    isIndex,
    expiry,
    expiries,
    spot,
    lotSize: lotSizeFor(sym),
    asOf: new Date().toISOString(),
    source: "live",
    rows,
    totals,
  };
}

function toQuote(q: Any, type: "CE" | "PE", strike: number, expiry: string): OptionQuote {
  return {
    strike,
    type,
    expiry,
    ltp: num(q.lastPrice),
    change: num(q.change),
    pctChange: num(q.pChange),
    iv: num(q.impliedVolatility),
    oi: num(q.openInterest),
    oiChange: num(q.changeinOpenInterest),
    volume: num(q.totalTradedVolume),
    bid: num(q.bidprice ?? q.bidPrice),
    ask: num(q.askPrice),
  };
}

export function sumTotals(rows: ChainRow[]) {
  const t = { ceOI: 0, peOI: 0, ceOIChange: 0, peOIChange: 0, ceVolume: 0, peVolume: 0 };
  for (const r of rows) {
    if (r.CE) { t.ceOI += r.CE.oi; t.ceOIChange += r.CE.oiChange; t.ceVolume += r.CE.volume; }
    if (r.PE) { t.peOI += r.PE.oi; t.peOIChange += r.PE.oiChange; t.peVolume += r.PE.volume; }
  }
  return t;
}

export async function fetchFutures(symbol: string): Promise<FuturesLadder> {
  const sym = symbol.toUpperCase();
  const data = await nseGet<Any>("quote-derivative", { symbol: sym });
  const stocks = (data.stocks as Any[] | undefined) ?? [];
  const contracts: FuturesContract[] = [];
  for (const s of stocks) {
    const meta = (s.metadata as Any | undefined) ?? {};
    const inst = String(meta.instrumentType ?? "");
    if (!/futures/i.test(inst)) continue;
    const ti = ((s.marketDeptOrderBook as Any | undefined)?.tradeInfo as Any | undefined) ?? {};
    contracts.push({
      symbol: sym,
      expiry: String(meta.expiryDate ?? ""),
      ltp: num(meta.lastPrice),
      change: num(meta.change),
      pctChange: num(meta.pChange),
      prevClose: num(meta.prevClose),
      oi: num(ti.openInterest),
      oiChange: num(ti.changeinOpenInterest),
      volume: num(ti.tradedVolume ?? meta.numberOfContractsTraded),
    });
  }
  contracts.sort((a, b) => expiryKey(a.expiry) - expiryKey(b.expiry));
  return {
    symbol: sym,
    spot: num(data.underlyingValue),
    asOf: new Date().toISOString(),
    source: "live",
    contracts: contracts.slice(0, 3),
  };
}

const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
function expiryKey(e: string): number {
  const [d, m, y] = e.split("-");
  return Number(y) * 10000 + (MON.indexOf((m ?? "").toLowerCase()) + 1) * 100 + Number(d);
}

export async function fetchIndices(): Promise<IndicesSnapshot> {
  const data = await nseGet<Any>("allIndices");
  const rows = (data.data as Any[] | undefined) ?? [];
  const wanted: Record<string, string> = {
    "NIFTY 50": "NIFTY",
    "NIFTY BANK": "BANKNIFTY",
    "NIFTY FINANCIAL SERVICES": "FINNIFTY",
    "NIFTY MIDCAP SELECT": "MIDCPNIFTY",
    "NIFTY NEXT 50": "NIFTYNXT50",
    "INDIA VIX": "INDIAVIX",
    "NIFTY IT": "NIFTYIT",
    "NIFTY AUTO": "NIFTYAUTO",
    "NIFTY PHARMA": "NIFTYPHARMA",
    "NIFTY METAL": "NIFTYMETAL",
    "NIFTY FMCG": "NIFTYFMCG",
    "NIFTY REALTY": "NIFTYREALTY",
    "NIFTY ENERGY": "NIFTYENERGY",
    "NIFTY PSU BANK": "NIFTYPSUBANK",
  };
  const indices: IndexQuote[] = [];
  let vix: IndexQuote | undefined;
  for (const r of rows) {
    const name = String(r.index ?? r.indexSymbol ?? "");
    const symbol = wanted[name];
    if (!symbol) continue;
    const q: IndexQuote = {
      name,
      symbol,
      last: num(r.last),
      change: num(r.variation),
      pctChange: num(r.percentChange),
      open: num(r.open),
      high: num(r.high),
      low: num(r.low),
      prevClose: num(r.previousClose),
      advances: num(r.advances),
      declines: num(r.declines),
      unchanged: num(r.unchanged),
    };
    if (symbol === "INDIAVIX") vix = q;
    else indices.push(q);
  }
  return { asOf: new Date().toISOString(), source: "live", indices, vix };
}

export async function fetchFnoUniverse(): Promise<FnoUniverse> {
  const data = await nseGet<Any>("equity-stockIndices", { index: "SECURITIES IN F&O" });
  const rows = (data.data as Any[] | undefined) ?? [];
  const adv = (data.advance as Any | undefined) ?? {};
  const stocks: FnoStock[] = rows
    .filter((r) => r.symbol && !/^NIFTY|^SECURITIES/i.test(String(r.symbol)) && r.priority !== 1)
    .map((r) => ({ symbol: String(r.symbol), last: num(r.lastPrice), pctChange: num(r.pChange) }));
  return {
    asOf: new Date().toISOString(),
    source: "live",
    stocks,
    advances: num(adv.advances),
    declines: num(adv.declines),
    unchanged: num(adv.unchanged),
    buildupCounts: { "Long Buildup": 0, "Short Buildup": 0, "Short Covering": 0, "Long Unwinding": 0, Neutral: 0 },
  };
}

export async function fetchFiiDii(): Promise<FiiDiiSnapshot> {
  const data = await nseGet<Any[]>("fiidiiTradeReact");
  const rows: FiiDiiRow[] = (Array.isArray(data) ? data : []).map((r) => ({
    date: String(r.date ?? ""),
    category: /dii/i.test(String(r.category)) ? "DII" : "FII/FPI",
    buyValue: num(r.buyValue),
    sellValue: num(r.sellValue),
    netValue: num(r.netValue),
  }));
  return { asOf: new Date().toISOString(), source: "live", rows };
}

export async function fetchBanList(): Promise<BanListSnapshot> {
  const text = await nseGetText("https://nsearchives.nseindia.com/content/fo/fo_secban.csv");
  const symbols = text
    .split(/\r?\n/)
    .slice(1)
    .map((l) => l.split(",")[1]?.trim())
    .filter((s): s is string => !!s && /^[A-Z&-]+$/.test(s));
  return { asOf: new Date().toISOString(), source: "live", symbols };
}

export async function fetchLotSizes(): Promise<Record<string, number>> {
  const text = await nseGetText("https://nsearchives.nseindia.com/content/fo/fo_mktlots.csv");
  const lines = text.split(/\r?\n/).filter(Boolean);
  const out: Record<string, number> = {};
  for (const line of lines.slice(1)) {
    const cols = line.split(",").map((c) => c.trim());
    const sym = cols[1];
    const lot = parseInt(cols[2] || cols[3] || "", 10);
    if (sym && isFinite(lot) && lot > 0) out[sym.toUpperCase()] = lot;
  }
  return out;
}

/**
 * Participant-wise OI CSVs from NSE Clearing. Published after the close, so walk back over recent
 * weekdays until two files are found (latest and previous trading day).
 */
export async function fetchParticipantOi(now = new Date()): Promise<ParticipantOiSnapshot> {
  const days: ParticipantDay[] = [];
  for (const d of recentTradingDates(now, 8)) {
    if (days.length === 2) break;
    try {
      const text = await nseGetText(`https://nsearchives.nseindia.com/content/nsccl/fao_participant_oi_${d.file}.csv`);
      days.push(parseParticipantCsv(text, d.label));
    } catch { /* not published (holiday or before the close): try the previous weekday */ }
  }
  if (!days.length) throw new Error("participant OI unavailable");
  return { asOf: new Date().toISOString(), source: "live", today: days[0], prev: days[1] };
}
