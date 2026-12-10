// Data facade: cache → live NSE → stale cache → sample. Every payload carries `source` and `asOf`.
import type { BanListSnapshot, Chain, DataSource, FiiDiiSnapshot, FnoUniverse, FuturesLadder, IndicesSnapshot } from "@/lib/types";
import { enrichChain } from "@/lib/analytics/enrich";
import { classifyBuildup } from "@/lib/analytics/oi";
import { cacheGet, cacheGetStale, cacheSet, TTL } from "./cache";
import { fetchBanList, fetchChain, fetchExpiries, fetchFiiDii, fetchFnoUniverse, fetchFutures, fetchIndices, fetchLotSizes } from "./nse/adapters";
import { nseLastError } from "./nse/client";
import { sampleBanList, sampleChain, sampleExpiries, sampleFiiDii, sampleFutures, sampleIndices, sampleUniverse } from "./sample/generate";
import { setLiveLots } from "./contracts";

const PROVIDER = process.env.DATA_PROVIDER ?? "nse"; // "nse" | "sample"
const FORCE_SAMPLE = PROVIDER === "sample";

type WithSource = { source: DataSource; asOf: string };

// Circuit breaker: after a failed live call, skip NSE for a minute so pages don't wait on retries.
const breaker = ((globalThis as unknown as { __fnoBreaker?: { until: number } }).__fnoBreaker ??= { until: 0 });
const BREAKER_MS = 60_000;

async function resolve<T extends WithSource>(key: string, ttl: number, live: () => Promise<T>, sample: () => T): Promise<T> {
  const hit = cacheGet<T>(key);
  if (hit) return { ...hit.value, source: hit.value.source === "sample" ? "sample" : "cache" };
  if (!FORCE_SAMPLE && Date.now() >= breaker.until) {
    try {
      const v = await live();
      cacheSet(key, v, ttl);
      return v;
    } catch (e) {
      breaker.until = Date.now() + BREAKER_MS;
      console.warn(`[data] live failed for ${key}: ${e instanceof Error ? e.message : e} — using cache/sample for ${BREAKER_MS / 1000}s`);
      const stale = cacheGetStale<T>(key);
      if (stale && stale.source !== "sample") return { ...stale, source: "cache" };
    }
  } else if (!FORCE_SAMPLE) {
    const stale = cacheGetStale<T>(key);
    if (stale && stale.source !== "sample") return { ...stale, source: "cache" };
  }
  const s = sample();
  cacheSet(key, s, Math.min(ttl, 60_000));
  return s;
}

type ExpiriesPayload = { symbol: string; expiries: string[]; source: DataSource; asOf: string };
export async function getExpiries(symbol: string): Promise<ExpiriesPayload> {
  const sym = symbol.toUpperCase();
  return resolve<ExpiriesPayload>(
    `expiries:${sym}`,
    TTL.expiries,
    async () => ({ symbol: sym, expiries: await fetchExpiries(sym), source: "live", asOf: new Date().toISOString() }),
    () => ({ symbol: sym, expiries: sampleExpiries(sym), source: "sample", asOf: new Date().toISOString() }),
  );
}

export async function getChain(symbol: string, expiry?: string): Promise<Chain> {
  const sym = symbol.toUpperCase();
  const exps = await getExpiries(sym);
  const exp = expiry && exps.expiries.includes(expiry) ? expiry : exps.expiries[0];
  const chain = await resolve(
    `chain:${sym}:${exp}`,
    TTL.chain,
    async () => {
      const c = await fetchChain(sym, exp);
      // attach near futures price if we can get it cheaply
      try {
        const f = await getFutures(sym);
        const near = f.contracts.find((x) => x.expiry === exp) ?? f.contracts[0];
        if (near && f.source !== "sample") c.futures = near.ltp;
      } catch { /* ignore */ }
      return enrichChain(c);
    },
    () => enrichChain(sampleChain(sym, exp)),
  );
  // expiries list from the authoritative call
  return { ...chain, expiries: exps.expiries.length ? exps.expiries : chain.expiries };
}

export async function getFutures(symbol: string): Promise<FuturesLadder> {
  const sym = symbol.toUpperCase();
  return resolve(`futures:${sym}`, TTL.futures, () => fetchFutures(sym), () => sampleFutures(sym));
}

export async function getIndices(): Promise<IndicesSnapshot> {
  return resolve("indices", TTL.indices, fetchIndices, sampleIndices);
}

export async function getUniverse(): Promise<FnoUniverse> {
  return resolve(
    "universe",
    TTL.universe,
    async () => {
      const u = await fetchFnoUniverse();
      // Enrich top names with futures OI (bounded to keep NSE calls modest)
      const top = u.stocks.slice(0, 25);
      for (const s of top) {
        try {
          const f = await getFutures(s.symbol);
          const near = f.contracts[0];
          if (near) {
            s.futPrice = near.ltp;
            s.futPctChange = near.pctChange;
            s.oi = near.oi;
            const prev = near.oi - near.oiChange;
            s.oiPctChange = prev > 0 ? (near.oiChange / prev) * 100 : 0;
            s.buildup = classifyBuildup(near.pctChange, s.oiPctChange);
          }
        } catch { /* skip */ }
      }
      for (const s of u.stocks) if (s.buildup) u.buildupCounts[s.buildup]++;
      return u;
    },
    sampleUniverse,
  );
}

export async function getFiiDii(): Promise<FiiDiiSnapshot> {
  return resolve("fiidii", TTL.fiidii, fetchFiiDii, sampleFiiDii);
}

export async function getBanList(): Promise<BanListSnapshot> {
  return resolve("banlist", TTL.banlist, fetchBanList, sampleBanList);
}

export async function refreshLots(): Promise<{ count: number; source: DataSource }> {
  const hit = cacheGet<Record<string, number>>("lots");
  if (hit) { setLiveLots(hit.value); return { count: Object.keys(hit.value).length, source: "cache" }; }
  if (FORCE_SAMPLE) return { count: 0, source: "sample" };
  try {
    const lots = await fetchLotSizes();
    cacheSet("lots", lots, TTL.lots);
    setLiveLots(lots);
    return { count: Object.keys(lots).length, source: "live" };
  } catch {
    return { count: 0, source: "sample" };
  }
}

export function providerInfo() {
  return { provider: PROVIDER, lastError: nseLastError() };
}
