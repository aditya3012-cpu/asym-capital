// Data facade: cache → live NSE → stale cache → sample. Every payload carries `source` and `asOf`.
import type { BanListSnapshot, Chain, DataSource, FiiDiiSnapshot, FnoUniverse, FuturesLadder, IndicesSnapshot, ParticipantOiSnapshot, ExpiryCalendarSnapshot, TermStructure } from "@/lib/types";
import { atmIV } from "@/lib/analytics/vol";
import { maxPain, pcr } from "@/lib/analytics/oi";
import { constantMaturityIv, realisedVol, termPoint } from "@/lib/analytics/term";
import { buildupMatrix, expirySummaries } from "@/lib/analytics/expiries";
import { ivRankPercentile } from "@/lib/analytics/vol";
import { readHistory, recordObservation } from "./history";
import { enrichChain } from "@/lib/analytics/enrich";
import { expiryKey } from "@/lib/pricing/black76";
import { classifyBuildup } from "@/lib/analytics/oi";
import { cacheGet, cacheGetStale, cacheSet, TTL } from "./cache";
import { fetchBanList, fetchParticipantOi, fetchChain, fetchExpiries, fetchFiiDii, fetchFnoUniverse, fetchFutures, fetchIndices, fetchLotSizes } from "./nse/adapters";
import { nseLastError } from "./nse/client";
import { sampleBanList, sampleParticipantOi, sampleChain, sampleExpiries, sampleFiiDii, sampleFutures, sampleHistory, sampleIndices, sampleUniverse } from "./sample/generate";
import { INDEX_SYMBOLS, setLiveLots } from "./contracts";
import { expiryCalendar } from "@/lib/analytics/calendar";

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
      // Attach a futures price only when a future expires on the same day as this chain. Using the
      // near-month future for a weekly chain would put the wrong forward under every IV.
      try {
        const f = await getFutures(sym);
        const same = f.contracts.find((x) => expiryKey(x.expiry) === expiryKey(exp));
        if (same && same.ltp > 0 && f.source !== "sample") c.futures = same.ltp;
        else delete c.futures;
      } catch { delete c.futures; }
      return enrichChain(c);
    },
    () => enrichChain(sampleChain(sym, exp)),
  );
  if (chain.source === "live") {
    const p = pcr(chain);
    void recordObservation(sym, {
      t: Date.now(), spot: chain.spot, expiry: chain.expiry, atmIv: round2(atmIV(chain)),
      pcr: isFinite(p.oi) ? round2(p.oi) : undefined, ceOI: chain.totals.ceOI, peOI: chain.totals.peOI, maxPain: maxPain(chain.rows).strike,
    }).catch(() => undefined);
  }
  // expiries list from the authoritative call
  return { ...chain, expiries: exps.expiries.length ? exps.expiries : chain.expiries };
}

const TERM_MAX_EXPIRIES = 6;

/** ATM IV, skew and surface for the next few expiries (each chain comes through the cache). */
export async function getTerm(symbol: string): Promise<TermStructure & { iv30: number }> {
  const sym = symbol.toUpperCase();
  const key = `term:${sym}`;
  const hit = cacheGet<TermStructure & { iv30: number }>(key);
  if (hit) return hit.value;
  const chains = await getChainsAll(sym);
  const now = new Date();
  const points = chains.map((c) => termPoint(c, now)).filter((p) => p.days > 0 && isFinite(p.atmIv));
  const source: DataSource = chains.some((c) => c.source === "sample") ? "sample" : chains.every((c) => c.source === "live") ? "live" : "cache";
  const iv30 = constantMaturityIv(points, 30);
  const out = { symbol: sym, spot: chains[0].spot, asOf: now.toISOString(), source, points, iv30: round2(iv30) };
  if (source === "live" && isFinite(iv30)) void recordObservation(sym, { t: now.getTime(), spot: chains[0].spot, atmIv30: iv30 }).catch(() => undefined);
  cacheSet(key, out, TTL.chain);
  return out;
}

/** The first TERM_MAX_EXPIRIES chains for a symbol, fetched one at a time (NSE throttles). */
async function getChainsAll(sym: string): Promise<Chain[]> {
  const exps = (await getExpiries(sym)).expiries.slice(0, TERM_MAX_EXPIRIES);
  const chains: Chain[] = [];
  for (const e of exps) {
    try { chains.push(await getChain(sym, e)); } catch { /* skip an expiry that fails */ }
  }
  if (!chains.length) throw new Error("no chains");
  return chains;
}

/** Positioning across expiries: per-expiry PCR / max pain / walls and a strike × expiry buildup grid. */
export async function getOiExpiries(symbol: string) {
  const sym = symbol.toUpperCase();
  const key = `oiexp:${sym}`;
  const hit = cacheGet<ReturnType<typeof buildOiExpiries>>(key);
  if (hit) return hit.value;
  const out = buildOiExpiries(sym, await getChainsAll(sym));
  cacheSet(key, out, TTL.chain);
  return out;
}

function buildOiExpiries(sym: string, chains: Chain[]) {
  const now = new Date();
  const source: DataSource = chains.some((c) => c.source === "sample") ? "sample" : chains.every((c) => c.source === "live") ? "live" : "cache";
  return { symbol: sym, spot: chains[0].spot, asOf: now.toISOString(), source, summaries: expirySummaries(chains, now), matrix: buildupMatrix(chains) };
}

/** Stored history with IV rank/percentile and realised vol. Sample mode returns a synthetic year. */
export async function getHistory(symbol: string) {
  const sym = symbol.toUpperCase();
  const term = await getTerm(sym).catch(() => undefined);
  const stored = term?.source === "sample" || FORCE_SAMPLE ? sampleHistory(sym) : await readHistory(sym);
  const source: DataSource = term?.source === "sample" || FORCE_SAMPLE ? "sample" : "live";
  const current = term?.iv30 ?? NaN;
  const ivs = stored.daily.map((d) => d.atmIv);
  const closes = stored.daily.map((d) => d.spot);
  const lastYear = ivs.slice(-252);
  return {
    symbol: sym,
    source,
    asOf: new Date().toISOString(),
    iv30: current,
    ivStats: ivRankPercentile(current, lastYear),
    realised: { rv10: round2(realisedVol(closes.slice(-11))), rv20: round2(realisedVol(closes.slice(-21))), rv60: round2(realisedVol(closes.slice(-61))) },
    daily: stored.daily,
    intraday: stored.intraday,
  };
}

function round2(x: number) {
  return isFinite(x) ? Math.round(x * 100) / 100 : NaN;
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

export async function getParticipantOi(): Promise<ParticipantOiSnapshot> {
  return resolve("participants", TTL.participants, () => fetchParticipantOi(), () => sampleParticipantOi());
}

/** Upcoming expiries across the index underlyings, merged by date (stock options expire with the monthly). */
export async function getExpiryCalendar(): Promise<ExpiryCalendarSnapshot> {
  const hit = cacheGet<ExpiryCalendarSnapshot>("calendar");
  if (hit) return hit.value;
  const bySymbol: Record<string, string[]> = {};
  let sample = false;
  for (const sym of INDEX_SYMBOLS) {
    try {
      const e = await getExpiries(sym);
      bySymbol[sym] = e.expiries;
      if (e.source === "sample") sample = true;
    } catch { /* skip */ }
  }
  const events = expiryCalendar(bySymbol, new Date(), 10);
  const out: ExpiryCalendarSnapshot = { asOf: new Date().toISOString(), source: sample ? "sample" : "live", events };
  cacheSet("calendar", out, TTL.calendar);
  return out;
}
