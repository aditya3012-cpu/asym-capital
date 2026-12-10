"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import { useEffect } from "react";
import { useStore } from "@/store/useStore";
import { useChain, useSymbols } from "@/hooks/useData";
import { fmtNum, fmtPct, fmtTime, signClass } from "@/lib/format";
import { daysToExpiry } from "@/lib/pricing/black76";
import type { DataSource } from "@/lib/types";

const TABS = [
  { href: "/builder", label: "Strategy Builder" },
  { href: "/chain", label: "Option Chain" },
  { href: "/oi", label: "OI Analytics" },
  { href: "/futures", label: "Futures" },
  { href: "/pulse", label: "Market Pulse" },
];

export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  return (
    <div className="flex flex-col min-h-screen">
      <header className="border-b border-border bg-panel/80 backdrop-blur sticky top-0 z-20">
        <div className="max-w-[1600px] mx-auto px-4 flex items-center gap-4 h-12">
          <div className="font-semibold tracking-tight text-[15px]">
            <span className="text-accent">F&amp;O</span> Research Terminal
          </div>
          <nav className="flex gap-1 ml-2">
            {TABS.map((t) => (
              <Link key={t.href} href={t.href} className={clsx("px-3 py-1.5 rounded-md text-[12.5px]", path.startsWith(t.href) ? "bg-panel2 text-text border border-border" : "text-muted hover:text-text")}>
                {t.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto"><UnderlyingBar /></div>
        </div>
      </header>
      <main className="flex-1 max-w-[1600px] w-full mx-auto px-4 py-4">{children}</main>
      <footer className="border-t border-border text-muted text-[11px] px-4 py-2 text-center">
        Research and analysis only — no order execution. Data is delayed/best-effort from NSE; margin, POP and Greeks are model estimates.
      </footer>
    </div>
  );
}

export function SourceBadge({ source, asOf }: { source?: DataSource; asOf?: string }) {
  if (!source) return null;
  const c = source === "live" ? "bg-up/15 text-up" : source === "cache" ? "bg-accent/15 text-accent" : "bg-warn/15 text-warn";
  return (
    <span className={clsx("chip", c)} title={source === "sample" ? "NSE unreachable — showing model-generated sample data" : ""}>
      {source.toUpperCase()}{asOf ? ` · ${fmtTime(asOf)}` : ""}
    </span>
  );
}

function UnderlyingBar() {
  const symbol = useStore((s) => s.symbol);
  const expiry = useStore((s) => s.expiry);
  const setSymbol = useStore((s) => s.setSymbol);
  const setExpiry = useStore((s) => s.setExpiry);
  const { data: syms } = useSymbols();
  const { data: chain, loading } = useChain();

  useEffect(() => {
    if (chain && !expiry) setExpiry(chain.expiry);
  }, [chain, expiry, setExpiry]);

  const dte = chain ? daysToExpiry(chain.expiry) : 0;
  return (
    <div className="flex items-center gap-2">
      <select className="input" value={symbol} onChange={(e) => setSymbol(e.target.value)}>
        <optgroup label="Indices">{(syms?.indices ?? ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY"]).map((s) => <option key={s}>{s}</option>)}</optgroup>
        <optgroup label="Stocks">{(syms?.stocks ?? []).map((s) => <option key={s}>{s}</option>)}</optgroup>
      </select>
      <select className="input" value={expiry ?? chain?.expiry ?? ""} onChange={(e) => setExpiry(e.target.value)}>
        {(chain?.expiries ?? (expiry ? [expiry] : [])).map((e) => <option key={e}>{e}</option>)}
      </select>
      {chain && (
        <div className="hidden md:flex items-center gap-3 mono text-[12px]">
          <span>Spot <b>{fmtNum(chain.spot)}</b></span>
          {chain.futures && <span className="text-muted">Fut {fmtNum(chain.futures)} <span className={signClass(chain.futures - chain.spot)}>(basis {fmtPct(((chain.futures - chain.spot) / chain.spot) * 100)})</span></span>}
          <span className="text-muted">{dte.toFixed(1)}d · lot {chain.lotSize}</span>
        </div>
      )}
      <SourceBadge source={chain?.source} asOf={chain?.asOf} />
      {loading && <span className="w-2 h-2 rounded-full bg-accent animate-pulse" />}
    </div>
  );
}
