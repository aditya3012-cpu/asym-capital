"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "@/store/useStore";
import { useChain, useSymbols } from "@/hooks/useData";
import { AlertsControl } from "@/components/AlertsControl";
import { fmtNum, fmtPct, fmtTime, signClass } from "@/lib/format";
import { daysToExpiry } from "@/lib/pricing/black76";
import { istClock, marketSession } from "@/lib/session";
import type { DataSource } from "@/lib/types";

const TABS = [
  { href: "/builder", label: "Strategy Builder", short: "Builder" },
  { href: "/chain", label: "Option Chain", short: "Chain" },
  { href: "/oi", label: "OI & Gamma", short: "OI" },
  { href: "/volatility", label: "Volatility", short: "Vol" },
  { href: "/futures", label: "Futures", short: "Futures" },
  { href: "/pulse", label: "Market Pulse", short: "Pulse" },
  { href: "/backtest", label: "Backtest", short: "Backtest" },
];

const FALLBACK_INDICES = ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY", "NIFTYNXT50"];

export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  return (
    <div className="flex flex-col min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 btn z-50">Skip to content</a>
      <header className="border-b border-border bg-panel/85 backdrop-blur sticky top-0 z-30">
        <div className="max-w-[1680px] mx-auto px-3 sm:px-4 flex flex-wrap items-center gap-x-4 gap-y-2 py-2">
          <Link href="/builder" className="font-semibold tracking-tight text-[15px] whitespace-nowrap">
            <span className="text-accent">F&amp;O</span> Research Terminal
          </Link>
          <nav aria-label="Main" className="order-3 lg:order-none w-full lg:w-auto flex gap-1 overflow-x-auto no-scrollbar">
            {TABS.map((t) => {
              const active = path.startsWith(t.href);
              return (
                <Link key={t.href} href={t.href} aria-current={active ? "page" : undefined} className={clsx("px-3 py-1.5 rounded-md text-[12.5px] whitespace-nowrap", active ? "bg-panel2 text-text border border-border" : "text-muted hover:text-text border border-transparent")}>
                  <span className="hidden sm:inline">{t.label}</span><span className="sm:hidden">{t.short}</span>
                </Link>
              );
            })}
          </nav>
          <div className="ml-auto"><UnderlyingBar /></div>
        </div>
      </header>
      <main id="main" className="flex-1 max-w-[1680px] w-full mx-auto px-3 sm:px-4 py-4">{children}</main>
      <footer className="border-t border-border text-muted text-[11px] px-4 py-3 text-center leading-relaxed">
        Research and analysis only — no order execution and not investment advice. Market data is best-effort from NSE&apos;s website and may be delayed;
        margin, probabilities and Greeks are model estimates. F&amp;O trading carries substantial risk.
      </footer>
    </div>
  );
}

export function SourceBadge({ source, asOf }: { source?: DataSource; asOf?: string }) {
  if (!source) return null;
  const c = source === "live" ? "bg-up/15 text-up" : source === "cache" ? "bg-accent/15 text-accent" : "bg-warn/15 text-warn";
  const title = source === "sample" ? "NSE unreachable — showing model-generated sample data" : source === "cache" ? "Served from cache (NSE temporarily unavailable or within refresh window)" : "Live from NSE";
  return (
    <span className={clsx("chip whitespace-nowrap", c)} title={title}>
      {source.toUpperCase()}{asOf ? ` · ${fmtTime(asOf)}` : ""}
    </span>
  );
}

function SessionClock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const tick = () => setNow(new Date());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 1000);
    return () => { clearTimeout(first); clearInterval(id); };
  }, []);
  if (!now) return null;
  const s = marketSession(now);
  return (
    <span className="hidden xl:inline-flex items-center gap-1.5 text-[11.5px] text-muted mono" title="NSE F&O session (exchange holidays not modelled)">
      <i className={clsx("inline-block w-1.5 h-1.5 rounded-full", s.state === "open" ? "bg-up" : s.state === "pre-open" ? "bg-warn" : "bg-muted")} />
      {s.label} · {istClock(now)}
    </span>
  );
}

function UnderlyingBar() {
  const symbol = useStore((s) => s.symbol);
  const expiry = useStore((s) => s.expiry);
  const setExpiry = useStore((s) => s.setExpiry);
  const { data: chain, loading, error } = useChain();

  useEffect(() => {
    if (chain && !expiry) setExpiry(chain.expiry);
  }, [chain, expiry, setExpiry]);

  // If the persisted expiry has lapsed, fall back to the nearest listed one.
  useEffect(() => {
    if (chain && expiry && chain.expiries.length && !chain.expiries.includes(expiry)) setExpiry(chain.expiries[0]);
  }, [chain, expiry, setExpiry]);

  const fwd = chain?.forward ?? chain?.futures;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <SessionClock />
      <SymbolPicker current={symbol} />
      <select aria-label="Expiry" className="input" value={expiry ?? chain?.expiry ?? ""} onChange={(e) => setExpiry(e.target.value)}>
        {(chain?.expiries ?? (expiry ? [expiry] : [])).map((e) => {
          const d = daysToExpiry(e);
          return <option key={e} value={e}>{e} · {d < 1 ? "expiry day" : `${Math.ceil(d)}d`}</option>;
        })}
      </select>
      {chain && (
        <div className="hidden md:flex items-center gap-3 mono text-[12px]">
          <span>Spot <b>{fmtNum(chain.spot)}</b></span>
          {fwd && (
            <span className="text-muted" title={chain.forwardSource === "futures" ? "Same-expiry futures price" : chain.forwardSource === "parity" ? "Forward implied by put-call parity" : "Spot carried at the model rate"}>
              Fwd {fmtNum(fwd)} <span className={signClass(fwd - chain.spot)}>({fmtPct(((fwd - chain.spot) / chain.spot) * 100)})</span>
            </span>
          )}
          <span className="text-muted">lot {chain.lotSize}</span>
        </div>
      )}
      <SourceBadge source={chain?.source} asOf={chain?.asOf} />
      <AlertsControl chain={chain} />
      {error && !chain && <span className="chip bg-down/15 text-down" title={error}>ERROR</span>}
      <span className={clsx("w-2 h-2 rounded-full", loading ? "bg-accent animate-pulse" : "bg-transparent")} aria-hidden />
    </div>
  );
}

/** Symbol button + ⌘K / Ctrl+K command palette with type-to-filter and keyboard navigation. */
function SymbolPicker({ current }: { current: string }) {
  const setSymbol = useStore((s) => s.setSymbol);
  const { data: syms } = useSymbols();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const all = useMemo(() => {
    const idxs = syms?.indices ?? FALLBACK_INDICES;
    return [...idxs.map((s) => ({ s, kind: "Index" })), ...(syms?.stocks ?? []).map((s) => ({ s, kind: "Stock" }))];
  }, [syms]);
  const list = useMemo(() => {
    const t = q.trim().toUpperCase();
    if (!t) return all;
    return all.filter((x) => x.s.includes(t)).sort((a, b) => Number(!a.s.startsWith(t)) - Number(!b.s.startsWith(t)));
  }, [all, q]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen((o) => !o); }
      else if (e.key === "/" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement)) { e.preventDefault(); setOpen(true); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => { if (open) setTimeout(() => inputRef.current?.focus(), 0); }, [open]);

  const choose = (s: string) => {
    if (s !== current) setSymbol(s);
    setOpen(false); setQ(""); setIdx(0);
  };

  return (
    <>
      <button className="btn flex items-center gap-2 mono font-semibold" onClick={() => setOpen(true)} aria-haspopup="dialog" title="Change underlying (⌘K / Ctrl+K or /)">
        {current}<kbd className="text-[10px] text-muted font-normal border border-border rounded px-1">⌘K</kbd>
      </button>
      {open && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center pt-[12vh] px-3" onMouseDown={() => setOpen(false)}>
          <div role="dialog" aria-modal="true" aria-label="Choose underlying" className="panel w-full max-w-md shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
            <input
              ref={inputRef}
              className="input w-full !rounded-b-none !border-0 !border-b !border-border text-[14px] !py-3 !px-4"
              placeholder="Search NIFTY, BANKNIFTY, RELIANCE…"
              value={q}
              aria-label="Search symbols"
              onChange={(e) => { setQ(e.target.value); setIdx(0); }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") { e.preventDefault(); setIdx((i) => Math.min(i + 1, list.length - 1)); }
                else if (e.key === "ArrowUp") { e.preventDefault(); setIdx((i) => Math.max(i - 1, 0)); }
                else if (e.key === "Enter" && list[idx]) choose(list[idx].s);
                else if (e.key === "Escape") setOpen(false);
              }}
            />
            <ul className="max-h-[50vh] overflow-auto py-1" role="listbox">
              {list.length === 0 && <li className="px-4 py-3 text-muted text-[12px]">No F&amp;O symbol matches “{q}”.</li>}
              {list.map((x, i) => (
                <li key={x.s} role="option" aria-selected={i === idx}>
                  <button className={clsx("w-full flex items-center justify-between px-4 py-1.5 text-left mono", i === idx ? "bg-panel2 text-accent" : "hover:bg-panel2")} onMouseEnter={() => setIdx(i)} onClick={() => choose(x.s)}>
                    <span>{x.s}{x.s === current && <span className="text-muted text-[11px] ml-2">current</span>}</span>
                    <span className="text-[10.5px] text-muted font-sans">{x.kind}</span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="px-4 py-2 border-t border-border text-[11px] text-muted">↑↓ to move · Enter to select · Esc to close</div>
          </div>
        </div>
      )}
    </>
  );
}
