"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { BanListSnapshot, Chain, FiiDiiSnapshot, FnoUniverse, FuturesLadder, IndicesSnapshot } from "@/lib/types";
import { useStore } from "@/store/useStore";

interface Poll<T> {
  data: T | undefined;
  error: string | undefined;
  loading: boolean;
  refresh: () => void;
}

export function usePoll<T>(url: string | null, intervalMs: number): Poll<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const tick = useRef(0);
  const [n, setN] = useState(0);
  const refresh = useCallback(() => setN((x) => x + 1), []);

  useEffect(() => {
    if (!url) return;
    let alive = true;
    const my = ++tick.current;
    queueMicrotask(() => { if (alive && my === tick.current) setLoading(true); });
    fetch(url)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error ?? r.statusText);
        return j as T;
      })
      .then((j) => { if (alive && my === tick.current) { setData(j); setError(undefined); } })
      .catch((e) => { if (alive && my === tick.current) setError(e.message); })
      .finally(() => { if (alive && my === tick.current) setLoading(false); });
    const id = setInterval(refresh, intervalMs);
    return () => { alive = false; clearInterval(id); };
  }, [url, intervalMs, n, refresh]);

  return { data, error, loading, refresh };
}

export function useChain(): Poll<Chain> & { symbol: string; expiry?: string } {
  const symbol = useStore((s) => s.symbol);
  const expiry = useStore((s) => s.expiry);
  const push = useStore((s) => s.pushOISnapshot);
  const url = `/api/chain?symbol=${encodeURIComponent(symbol)}${expiry ? `&expiry=${encodeURIComponent(expiry)}` : ""}`;
  const p = usePoll<Chain>(url, 20_000);
  useEffect(() => {
    const c = p.data;
    if (!c) return;
    const strikes: Record<number, { ce: number; pe: number }> = {};
    for (const r of c.rows) strikes[r.strike] = { ce: r.CE?.oi ?? 0, pe: r.PE?.oi ?? 0 };
    push({ t: Date.now(), symbol: c.symbol, expiry: c.expiry, spot: c.spot, pcr: c.totals.ceOI ? c.totals.peOI / c.totals.ceOI : 0, strikes, totals: { ce: c.totals.ceOI, pe: c.totals.peOI } });
  }, [p.data, push]);
  return { ...p, symbol, expiry };
}

export function useFutures(symbol: string) {
  return usePoll<FuturesLadder>(`/api/futures?symbol=${encodeURIComponent(symbol)}`, 30_000);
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
