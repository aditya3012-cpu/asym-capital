import { expiryDate } from "../pricing/black76";

const parseExpiry = (e: string) => expiryDate(e).getTime();

export interface ExpiryEvent {
  expiry: string;
  /** Epoch ms of the expiry date (00:00 UTC of the calendar day). */
  date: number;
  weekday: string;
  days: number;
  symbols: { symbol: string; kind: "weekly" | "monthly" }[];
}

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** An expiry is the monthly one when the same weekday a week later falls in the next month. */
export function isMonthlyExpiry(expiry: string): boolean {
  const t = parseExpiry(expiry);
  if (!isFinite(t)) return false;
  const d = new Date(t), next = new Date(t + 7 * 86400000);
  return d.getUTCMonth() !== next.getUTCMonth();
}

/**
 * Merge each underlying's expiry list into a dated calendar, nearest first. Expiries already past
 * (in IST) are dropped. `limit` caps the number of dates returned.
 */
export function expiryCalendar(bySymbol: Record<string, string[]>, now: Date, limit = 10): ExpiryEvent[] {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const today = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate());
  const map = new Map<number, ExpiryEvent>();
  for (const [symbol, list] of Object.entries(bySymbol)) {
    for (const e of list) {
      const t = parseExpiry(e);
      if (!isFinite(t)) continue;
      const day = Date.UTC(new Date(t).getUTCFullYear(), new Date(t).getUTCMonth(), new Date(t).getUTCDate());
      if (day < today) continue;
      const ev = map.get(day) ?? { expiry: e, date: day, weekday: WD[new Date(day).getUTCDay()], days: Math.round((day - today) / 86400000), symbols: [] };
      if (!ev.symbols.some((s) => s.symbol === symbol)) ev.symbols.push({ symbol, kind: isMonthlyExpiry(e) ? "monthly" : "weekly" });
      map.set(day, ev);
    }
  }
  return [...map.values()].sort((a, b) => a.date - b.date).slice(0, limit);
}
