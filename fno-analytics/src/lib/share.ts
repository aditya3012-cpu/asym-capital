// Share a strategy as a URL fragment and export it as CSV/JSON. Fragments never reach the server,
// and everything decoded is validated field by field before it is used.
import type { Leg } from "./strategy/types";
import { SYMBOL_RE } from "./constants";
import { isValidExpiry } from "./pricing/black76";

export interface SharedStrategy { symbol: string; legs: Leg[] }

type Packed = [Leg["instrument"], 0 | 1, number, string, number, number, number, 0 | 1];

function b64urlEncode(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlDecode(s: string): string {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

export function encodeStrategy(symbol: string, legs: Leg[]): string {
  const packed: Packed[] = legs.map((l) => [l.instrument, l.side === "BUY" ? 1 : 0, l.strike, l.expiry, l.lots, l.price, l.iv, l.disabled ? 1 : 0]);
  return b64urlEncode(JSON.stringify({ v: 1, s: symbol, l: packed }));
}

const finite = (x: unknown, lo: number, hi: number) => typeof x === "number" && isFinite(x) && x >= lo && x <= hi;

/** Decode a shared strategy; returns undefined for anything malformed. */
export function decodeStrategy(token: string, makeId: () => string): SharedStrategy | undefined {
  if (!token || token.length > 4000) return undefined;
  try {
    const j = JSON.parse(b64urlDecode(token)) as { v?: number; s?: unknown; l?: unknown };
    if (j.v !== 1 || typeof j.s !== "string" || !SYMBOL_RE.test(j.s) || !Array.isArray(j.l) || j.l.length > 12) return undefined;
    const legs: Leg[] = [];
    for (const raw of j.l as unknown[]) {
      if (!Array.isArray(raw) || raw.length < 7) return undefined;
      const [inst, side, strike, expiry, lots, price, iv, disabled] = raw as unknown[];
      if (inst !== "CE" && inst !== "PE" && inst !== "FUT") return undefined;
      if (typeof expiry !== "string" || !isValidExpiry(expiry)) return undefined;
      if (!finite(strike, 0, 1e7) || !finite(lots, 1, 10000) || !Number.isInteger(lots) || !finite(price, 0, 1e7) || !finite(iv, 0, 500)) return undefined;
      legs.push({ id: makeId(), instrument: inst, side: side === 1 ? "BUY" : "SELL", strike: strike as number, expiry, lots: lots as number, price: price as number, iv: iv as number, disabled: disabled === 1 || undefined });
    }
    return { symbol: j.s, legs };
  } catch {
    return undefined;
  }
}

/** CSV of the legs (one row per leg), quoted where needed. */
export function legsToCsv(symbol: string, lotSize: number, legs: Leg[]): string {
  const head = ["symbol", "side", "instrument", "strike", "expiry", "lots", "quantity", "entry_price", "iv_pct", "enabled"];
  const rows = legs.map((l) => [symbol, l.side, l.instrument, l.instrument === "FUT" ? "" : l.strike, l.expiry, l.lots, l.lots * lotSize, l.price, l.instrument === "FUT" ? "" : l.iv, l.disabled ? "no" : "yes"]);
  const cell = (v: unknown) => {
    const s = String(v);
    // Neutralise spreadsheet formula injection and quote separators.
    const safe = /^[=+\-@]/.test(s) && isNaN(Number(s)) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [head, ...rows].map((r) => r.map(cell).join(",")).join("\n");
}

export function downloadText(filename: string, text: string, mime = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
