// Server-side history: daily ATM-IV / spot closes (for IV rank, percentile and realised vol) and
// intraday OI/PCR snapshots, recorded whenever live data is fetched.
//
// Stored as one small JSON file per symbol under FNO_DATA_DIR (default ./.data). If the filesystem
// is read-only (some serverless hosts) the store keeps working in memory for the process lifetime.
import { promises as fs } from "node:fs";
import path from "node:path";
import { SYMBOL_RE } from "@/lib/constants";

export interface DailyPoint { date: string; spot: number; atmIv: number; pcr?: number }
export interface IntradayPoint { t: number; spot: number; atmIv?: number; pcr?: number; ceOI?: number; peOI?: number; maxPain?: number; expiry?: string }
export interface SymbolHistory { symbol: string; daily: DailyPoint[]; intraday: IntradayPoint[] }

const DIR = process.env.FNO_DATA_DIR ?? path.join(process.cwd(), ".data");
const MAX_DAILY = 520; // ~2 years of sessions
const INTRADAY_KEEP_MS = 3 * 24 * 3600_000;
const INTRADAY_MIN_GAP_MS = 2 * 60_000;

interface Mem { data: Map<string, SymbolHistory>; dirty: Set<string>; timer?: ReturnType<typeof setTimeout>; fsOk: boolean }
const g = globalThis as unknown as { __fnoHist?: Mem };
const mem: Mem = (g.__fnoHist ??= { data: new Map(), dirty: new Set(), fsOk: true });

/** IST calendar date (YYYY-MM-DD) for an instant. */
export function istDate(t: number): string {
  return new Date(t + 5.5 * 3600_000).toISOString().slice(0, 10);
}

function file(symbol: string) {
  return path.join(DIR, `${symbol}.json`);
}

async function load(symbol: string): Promise<SymbolHistory> {
  const hit = mem.data.get(symbol);
  if (hit) return hit;
  let h: SymbolHistory = { symbol, daily: [], intraday: [] };
  if (mem.fsOk) {
    try {
      const j = JSON.parse(await fs.readFile(file(symbol), "utf8")) as SymbolHistory;
      if (Array.isArray(j.daily) && Array.isArray(j.intraday)) h = { symbol, daily: j.daily, intraday: j.intraday };
    } catch { /* first run or unreadable: start empty */ }
  }
  mem.data.set(symbol, h);
  return h;
}

function scheduleFlush() {
  if (mem.timer || !mem.fsOk) return;
  mem.timer = setTimeout(async () => {
    mem.timer = undefined;
    const keys = [...mem.dirty];
    mem.dirty.clear();
    try {
      await fs.mkdir(DIR, { recursive: true });
      for (const k of keys) {
        const h = mem.data.get(k);
        if (!h) continue;
        const tmp = file(k) + ".tmp";
        await fs.writeFile(tmp, JSON.stringify(h));
        await fs.rename(tmp, file(k));
      }
    } catch (e) {
      mem.fsOk = false;
      console.warn(`[history] filesystem unavailable, keeping history in memory: ${e instanceof Error ? e.message : e}`);
    }
  }, 5_000);
}

/** Record an observation. Daily rows keep the latest value of each IST date (≈ the close). */
export async function recordObservation(symbol: string, p: IntradayPoint & { atmIv30?: number }): Promise<void> {
  if (!SYMBOL_RE.test(symbol) || !(p.spot > 0)) return;
  const h = await load(symbol);
  const last = h.intraday[h.intraday.length - 1];
  if (!last || p.t - last.t >= INTRADAY_MIN_GAP_MS) {
    const { atmIv30: _unused, ...point } = p;
    void _unused;
    h.intraday.push(point);
    h.intraday = h.intraday.filter((x) => p.t - x.t <= INTRADAY_KEEP_MS);
  }
  // Daily rows use the 30-day constant-maturity IV only, so rank/percentile compare like with like
  // (near-expiry ATM IV swings with days-to-expiry and would distort the history).
  const iv = p.atmIv30;
  if (iv !== undefined && isFinite(iv) && iv > 0) {
    const date = istDate(p.t);
    const row: DailyPoint = { date, spot: p.spot, atmIv: Math.round(iv * 100) / 100, pcr: p.pcr };
    const i = h.daily.findIndex((d) => d.date === date);
    if (i >= 0) h.daily[i] = row; else h.daily.push(row);
    h.daily.sort((a, b) => a.date.localeCompare(b.date));
    if (h.daily.length > MAX_DAILY) h.daily = h.daily.slice(-MAX_DAILY);
  }
  mem.dirty.add(symbol);
  scheduleFlush();
}

export async function readHistory(symbol: string): Promise<SymbolHistory> {
  const h = await load(symbol);
  return { symbol, daily: [...h.daily], intraday: [...h.intraday] };
}
