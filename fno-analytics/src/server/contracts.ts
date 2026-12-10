// Contract reference data (Nov 2026). Lot sizes refresh from NSE's fo_mktlots.csv when reachable.
import { formatExpiry } from "@/lib/pricing/black76";

export const INDEX_SYMBOLS = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "NIFTYNXT50"];

export const DEFAULT_LOTS: Record<string, number> = {
  NIFTY: 65,
  BANKNIFTY: 30,
  FINNIFTY: 60,
  MIDCPNIFTY: 120,
  NIFTYNXT50: 25,
  RELIANCE: 500,
  HDFCBANK: 550,
  ICICIBANK: 700,
  INFY: 400,
  TCS: 175,
  SBIN: 750,
  AXISBANK: 625,
  KOTAKBANK: 400,
  ITC: 1600,
  LT: 175,
  BAJFINANCE: 750,
  MARUTI: 50,
  TATAMOTORS: 550,
  TATASTEEL: 5500,
  HINDUNILVR: 300,
  BHARTIARTL: 475,
  ADANIENT: 300,
  SUNPHARMA: 350,
  WIPRO: 1500,
  HCLTECH: 350,
  ONGC: 1925,
  NTPC: 1500,
  POWERGRID: 1800,
  COALINDIA: 1350,
  JSWSTEEL: 675,
  TITAN: 175,
  ULTRACEMCO: 50,
  ASIANPAINT: 250,
  DRREDDY: 625,
  CIPLA: 375,
  BAJAJFINSV: 250,
  HINDALCO: 1400,
  TECHM: 600,
  INDUSINDBK: 500,
  GRASIM: 250,
  DLF: 825,
  VEDL: 1150,
};

const lotsState = ((globalThis as unknown as { __fnoLots?: { lots: Record<string, number> } }).__fnoLots ??= { lots: {} });
export function setLiveLots(l: Record<string, number>) {
  lotsState.lots = l;
}
export function lotSizeFor(symbol: string): number {
  const s = symbol.toUpperCase();
  return lotsState.lots[s] ?? DEFAULT_LOTS[s] ?? 1;
}

export const SECTORS: Record<string, string> = {
  HDFCBANK: "Banks", ICICIBANK: "Banks", SBIN: "Banks", AXISBANK: "Banks", KOTAKBANK: "Banks", INDUSINDBK: "Banks",
  INFY: "IT", TCS: "IT", WIPRO: "IT", HCLTECH: "IT", TECHM: "IT",
  RELIANCE: "Energy", ONGC: "Energy", NTPC: "Energy", POWERGRID: "Energy", COALINDIA: "Energy",
  TATASTEEL: "Metals", JSWSTEEL: "Metals", HINDALCO: "Metals", VEDL: "Metals",
  MARUTI: "Auto", TATAMOTORS: "Auto",
  ITC: "FMCG", HINDUNILVR: "FMCG", ASIANPAINT: "FMCG", TITAN: "Consumer",
  SUNPHARMA: "Pharma", DRREDDY: "Pharma", CIPLA: "Pharma",
  BAJFINANCE: "NBFC", BAJAJFINSV: "NBFC",
  LT: "Infra", ULTRACEMCO: "Cement", GRASIM: "Cement", DLF: "Realty", BHARTIARTL: "Telecom", ADANIENT: "Conglomerate",
};

/** Next N NIFTY weekly expiries (Tuesdays) from `from`, plus month-end Tuesdays for monthly symbols. */
export function generateExpiries(symbol: string, from = new Date(), count = 6): string[] {
  const out: string[] = [];
  const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  if (symbol.toUpperCase() === "NIFTY") {
    // weekly Tuesdays
    while (out.length < count) {
      d.setUTCDate(d.getUTCDate() + 1);
      if (d.getUTCDay() === 2) out.push(formatExpiry(new Date(d)));
    }
    return out;
  }
  // monthly: last Tuesday of each month
  let y = from.getUTCFullYear(), m = from.getUTCMonth();
  while (out.length < Math.min(count, 3)) {
    const last = new Date(Date.UTC(y, m + 1, 0));
    while (last.getUTCDay() !== 2) last.setUTCDate(last.getUTCDate() - 1);
    if (last.getTime() > from.getTime()) out.push(formatExpiry(last));
    m++;
    if (m > 11) { m = 0; y++; }
  }
  return out;
}
