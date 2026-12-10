// Shared domain types for the F&O analytics app.

export type OptionType = "CE" | "PE";

export interface OptionQuote {
  strike: number;
  type: OptionType;
  expiry: string; // DD-Mon-YYYY
  ltp: number;
  change: number; // absolute change in LTP
  pctChange: number;
  iv: number; // implied vol in % (as reported by NSE, or solved)
  oi: number; // in contracts (NSE reports in lots)
  oiChange: number;
  volume: number;
  bid: number;
  ask: number;
  // Computed server-side
  ivCalc?: number; // solved from LTP, %
  delta?: number;
  gamma?: number;
  theta?: number; // per calendar day
  vega?: number; // per 1 vol point
  rho?: number;
  intrinsic?: number;
  timeValue?: number;
  buildup?: Buildup;
}

export type Buildup =
  | "Long Buildup"
  | "Short Buildup"
  | "Short Covering"
  | "Long Unwinding"
  | "Neutral";

export interface ChainRow {
  strike: number;
  CE?: OptionQuote;
  PE?: OptionQuote;
}

export interface Chain {
  symbol: string;
  isIndex: boolean;
  expiry: string;
  expiries: string[];
  spot: number;
  futures?: number; // near-month futures for this expiry if available
  lotSize: number;
  asOf: string; // ISO timestamp
  source: DataSource;
  rows: ChainRow[];
  totals: {
    ceOI: number;
    peOI: number;
    ceOIChange: number;
    peOIChange: number;
    ceVolume: number;
    peVolume: number;
  };
}

export type DataSource = "live" | "cache" | "sample";

export interface FuturesContract {
  symbol: string;
  expiry: string;
  ltp: number;
  change: number;
  pctChange: number;
  oi: number;
  oiChange: number;
  volume: number;
  prevClose: number;
}

export interface FuturesLadder {
  symbol: string;
  spot: number;
  asOf: string;
  source: DataSource;
  contracts: FuturesContract[]; // near, next, far
}

export interface IndexQuote {
  name: string; // e.g. "NIFTY 50"
  symbol: string; // e.g. NIFTY
  last: number;
  change: number;
  pctChange: number;
  open: number;
  high: number;
  low: number;
  prevClose: number;
  advances?: number;
  declines?: number;
  unchanged?: number;
}

export interface IndicesSnapshot {
  asOf: string;
  source: DataSource;
  indices: IndexQuote[];
  vix?: IndexQuote;
}

export interface FnoStock {
  symbol: string;
  last: number;
  pctChange: number;
  // Futures-derived if available
  futPrice?: number;
  futPctChange?: number;
  oi?: number;
  oiPctChange?: number;
  buildup?: Buildup;
  sector?: string;
}

export interface FnoUniverse {
  asOf: string;
  source: DataSource;
  stocks: FnoStock[];
  advances: number;
  declines: number;
  unchanged: number;
  buildupCounts: Record<Buildup, number>;
}

export interface FiiDiiRow {
  date: string;
  category: "FII/FPI" | "DII";
  buyValue: number; // Rs crore
  sellValue: number;
  netValue: number;
}

export interface FiiDiiSnapshot {
  asOf: string;
  source: DataSource;
  rows: FiiDiiRow[];
}

export interface BanListSnapshot {
  asOf: string;
  source: DataSource;
  symbols: string[];
}

export interface HealthResponse {
  nseReachable: boolean;
  lastError?: string;
  cacheKeys: number;
  provider: string;
}
