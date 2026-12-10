// Shared model defaults. The rate only drives discounting: forwards come from the market
// (futures or put-call parity), so a ±1% error here moves option values by a few paise.
export const DEFAULT_RATE_PCT = 6.5;
export const DEFAULT_RATE = DEFAULT_RATE_PCT / 100;

/** NSE index option symbols with listed weekly or monthly options. */
export const INDEX_SYMBOLS = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "NIFTYNXT50"] as const;

export function isIndexSymbol(symbol: string): boolean {
  return (INDEX_SYMBOLS as readonly string[]).includes(symbol.toUpperCase());
}

/** Valid NSE symbol characters (letters, digits, & and -), 1–20 chars. */
export const SYMBOL_RE = /^[A-Z0-9&-]{1,20}$/;
