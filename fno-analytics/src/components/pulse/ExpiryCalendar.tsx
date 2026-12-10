"use client";
import clsx from "clsx";
import { useExpiryCalendar } from "@/hooks/useData";
import { useStore } from "@/store/useStore";
import { Panel, Skeleton } from "@/components/ui";
import { SourceBadge } from "@/components/Shell";

/** Upcoming index expiries by date, with weekly/monthly tags. Clicking a symbol opens it at that expiry. */
export function ExpiryCalendar({ className }: { className?: string }) {
  const { data } = useExpiryCalendar();
  const symbol = useStore((s) => s.symbol);
  const setSymbol = useStore((s) => s.setSymbol);
  const setExpiry = useStore((s) => s.setExpiry);
  return (
    <Panel className={className} title="Expiry calendar" subtitle="Index options; stock F&O expires with the monthly" right={data && <SourceBadge source={data.source} asOf={data.asOf} />}>
      {!data ? <Skeleton rows={6} /> : !data.events.length ? <div className="text-muted text-[12px]">No upcoming expiries listed.</div> : (
        <ul className="flex flex-col divide-y divide-border">
          {data.events.map((e) => (
            <li key={e.date} className="py-1.5 flex items-start gap-3">
              <div className="w-16 shrink-0">
                <div className="mono text-[12.5px] font-semibold">{e.expiry.slice(0, 6)}</div>
                <div className="text-[10.5px] text-muted">{e.weekday} · {e.days === 0 ? "today" : `${e.days}d`}</div>
              </div>
              <div className="flex flex-wrap gap-1">
                {e.symbols.map((s) => (
                  <button key={s.symbol} className={clsx("chip", s.kind === "monthly" ? "bg-violet/20 text-violet" : "bg-panel2 text-text")} title={`${s.symbol} ${s.kind} expiry ${e.expiry}`} onClick={() => { if (s.symbol !== symbol) setSymbol(s.symbol); setExpiry(e.expiry); }}>
                    {s.symbol}{s.kind === "monthly" ? " · M" : ""}
                  </button>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
