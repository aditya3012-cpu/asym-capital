import type { ChainRow, OptionQuote } from "../types";

/** Mid price when the quote is two-sided and reasonably tight, else LTP. */
export function quotePrice(q: OptionQuote | undefined): number {
  if (!q) return NaN;
  if (q.bid > 0 && q.ask >= q.bid) {
    const mid = (q.bid + q.ask) / 2;
    if ((q.ask - q.bid) / mid <= 0.2) return mid;
  }
  return q.ltp > 0 ? q.ltp : NaN;
}

/**
 * Forward implied by put-call parity, F = K + e^{rT}(C − P), taken as the median over the strikes
 * nearest spot that have both sides priced. Using several strikes and the median makes this robust
 * to one stale LTP. Returns undefined when fewer than one usable strike exists.
 */
export function impliedForward(rows: ChainRow[], spot: number, T: number, r: number, nStrikes = 7): { forward: number; used: number } | undefined {
  const candidates = rows
    .filter((row) => row.CE && row.PE)
    .map((row) => ({ row, d: Math.abs(row.strike - spot) }))
    .sort((a, b) => a.d - b.d)
    .slice(0, nStrikes);
  const growth = Math.exp(r * Math.max(T, 0));
  const fs: number[] = [];
  for (const { row } of candidates) {
    const c = quotePrice(row.CE), p = quotePrice(row.PE);
    if (!isFinite(c) || !isFinite(p)) continue;
    const f = row.strike + growth * (c - p);
    // discard absurd values (stale prints): more than 5% from spot
    if (f > 0 && Math.abs(f - spot) / spot < 0.05) fs.push(f);
  }
  if (!fs.length) return undefined;
  fs.sort((a, b) => a - b);
  const m = fs.length >> 1;
  const forward = fs.length % 2 ? fs[m] : 0.5 * (fs[m - 1] + fs[m]);
  return { forward, used: fs.length };
}
