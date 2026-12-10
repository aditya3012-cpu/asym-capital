"use client";
import type { BuildupMatrix, ExpirySummary } from "@/lib/analytics/expiries";
import { useCallback, useEffect, useRef, useState } from "react";
import type { BanListSnapshot, Chain, FiiDiiSnapshot, FnoUniverse, FuturesLadder, IndicesSnapshot, ParticipantOiSnapshot, ExpiryCalendarSnapshot, TermStructure } from "@/lib/types";
import type { DailyPoint, IntradayPoint } from "@/server/history";
import { useStore } from "@/store/useStore";

export interface Poll<T> {
  data: T | undefined;
  error: string | undefined;
  loading: boolean;
  /** When the current data was received (epoch ms). */
  updatedAt: number | undefined;
  refresh: () => void;
}

/**
 * Poll a JSON endpoint. Requests never overlap (the next one is scheduled after the previous
 * settles), a URL change aborts the in-flight request, and polling pauses while the tab is hidden
 * and resumes with an immediate refresh when it becomes visible again.
 */
export function usePoll<T>(url: string | null, intervalMs: number): Poll<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number>();
  const [n, setN] = useState(0);
  const refresh = useCallback(() => setN((x) => x + 1), []);
  const urlRef = useRef(url);

  useEffect(() => {
    if (!url) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let ctrl: AbortController | undefined;
    const urlChanged = urlRef.current !== url;
    urlRef.current = url;

    const schedule = (ms: number) => {
      clearTimeout(timer);
      if (alive) timer = setTimeout(run, ms);
    };
    async function run() {
      if (!alive) return;
      if (typeof document !== "undefined" && document.hidden) return; // resumed by visibilitychange
      ctrl?.abort();
      ctrl = new AbortController();
      setLoading(true);
      try {
        const r = await fetch(url!, { signal: ctrl.signal, cache: "no-store" });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error((j as { error?: string }).error ?? `HTTP ${r.status}`);
        if (alive) { setData(j as T); setError(undefined); setUpdatedAt(Date.now()); }
      } catch (e) {
        if (alive && !(e instanceof DOMException && e.name === "AbortError")) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (alive) { setLoading(false); schedule(intervalMs); }
      }
    }
    const onVisible = () => { if (!document.hidden) schedule(0); };
    if (urlChanged) queueMicrotask(() => { if (alive) setError(undefined); });
    schedule(0);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      clearTimeout(timer);
      ctrl?.abort();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [url, intervalMs, n]);

  return { data, error, loading, updatedAt, refresh };
}

export function chainUrl(symbol: string, expiry?: string) {
  return `/api/chain?symbol=${encodeURIComponent(symbol)}${expiry ? `&expiry=${encodeURIComponent(expiry)}` : ""}`;
}

export function useChain(): Poll<Chain> & { symbol: string; expiry?: string } {
  const symbol = useStore((s) => s.symbol);
  const expiry = useStore((s) => s.expiry);
  const push = useStore((s) => s.pushOISnapshot);
  const p = usePoll<Chain>(chainUrl(symbol, expiry), 20_000);
  // Only hand out a chain that matches the selected underlying (avoid a stale symbol flashing).
  const data = p.data && p.data.symbol === symbol && (!expiry || p.data.expiry === expiry) ? p.data : undefined;
  useEffect(() => {
    const c = data;
    if (!c) return;
    const strikes: Record<number, { ce: number; pe: number }> = {};
    for (const r of c.rows) strikes[r.strike] = { ce: r.CE?.oi ?? 0, pe: r.PE?.oi ?? 0 };
    push({ t: Date.now(), symbol: c.symbol, expiry: c.expiry, spot: c.spot, pcr: c.totals.ceOI ? c.totals.peOI / c.totals.ceOI : 0, strikes, totals: { ce: c.totals.ceOI, pe: c.totals.peOI } });
  }, [data, push]);
  return { ...p, data, symbol, expiry };
}

/** A chain for an arbitrary expiry (e.g. the next expiry for calendar legs). */
export function useChainFor(symbol: string, expiry: string | undefined) {
  return usePoll<Chain>(expiry ? chainUrl(symbol, expiry) : null, 60_000);
}

export function useFutures(symbol: string) {
  return usePoll<FuturesLadder>(`/api/futures?symbol=${encodeURIComponent(symbol)}`, 30_000);
}
export function useTerm(symbol: string) {
  return usePoll<TermStructure & { iv30: number }>(`/api/term?symbol=${encodeURIComponent(symbol)}`, 60_000);
}
export function useParticipantOi() {
  return usePoll<ParticipantOiSnapshot>("/api/participants", 30 * 60_000);
}
export function useExpiryCalendar() {
  return usePoll<ExpiryCalendarSnapshot>("/api/calendar", 30 * 60_000);
}
export interface OiExpiriesPayload {
  symbol: string;
  spot: number;
  asOf: string;
  source: TermStructure["source"];
  summaries: ExpirySummary[];
  matrix: BuildupMatrix;
}
export function useOiExpiries(symbol: string) {
  return usePoll<OiExpiriesPayload>(`/api/oi-expiries?symbol=${encodeURIComponent(symbol)}`, 60_000);
}
export interface HistoryPayload {
  symbol: string;
  source: TermStructure["source"];
  asOf: string;
  iv30: number;
  ivStats: { rank: number; percentile: number; low: number; high: number; n: number };
  realised: { rv10: number; rv20: number; rv60: number };
  daily: DailyPoint[];
  intraday: IntradayPoint[];
}
export function useHistory(symbol: string) {
  return usePoll<HistoryPayload>(`/api/history?symbol=${encodeURIComponent(symbol)}`, 300_000);
}
export function useIndices() {
  return usePoll<IndicesSnapshot>("/api/indices", 30_000);
}
export function useUniverse() {
  return usePoll<FnoUniverse>("/api/universe", 60_000);
}
export function useFiiDii() {
  return usePoll<FiiDiiSnapshot>("/api/fiidii", 600_000);
}
export function useBanList() {
  return usePoll<BanListSnapshot>("/api/banlist", 3600_000);
}
export function useSymbols() {
  return usePoll<{ indices: string[]; stocks: string[] }>("/api/symbols", 3600_000);
}
