"use client";
import clsx from "clsx";

export function Panel({ title, right, children, className, subtitle }: { title?: React.ReactNode; subtitle?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={clsx("panel p-3 flex flex-col gap-2 min-w-0", className)}>
      {(title || right) && (
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-[12px] uppercase tracking-wide text-muted font-medium">{title}</h2>
            {subtitle && <div className="text-[11px] text-muted/80 mt-0.5">{subtitle}</div>}
          </div>
          <div className="flex flex-wrap items-center gap-2">{right}</div>
        </header>
      )}
      {children}
    </section>
  );
}

export function Metric({ label, value, sub, tone, hint }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: "up" | "down" | "muted" | "accent" | "warn"; hint?: string }) {
  return (
    <div className="bg-panel2 border border-border rounded-lg px-3 py-2 min-w-0" title={hint}>
      <div className="text-[10.5px] uppercase tracking-wide text-muted truncate">{label}{hint && <span className="ml-1 text-muted/60">ⓘ</span>}</div>
      <div className={clsx("mono text-[15px] font-semibold leading-tight mt-0.5 truncate", tone === "up" && "text-up", tone === "down" && "text-down", tone === "muted" && "text-muted", tone === "accent" && "text-accent", tone === "warn" && "text-warn")}>{value}</div>
      {sub && <div className="text-[10.5px] text-muted mt-0.5 truncate">{sub}</div>}
    </div>
  );
}

export function Empty({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="text-muted text-center py-8 text-[12.5px] flex flex-col items-center gap-3">
      <div>{children}</div>
      {action}
    </div>
  );
}

/** Placeholder blocks shown while the first payload loads. */
export function Skeleton({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div className={clsx("flex flex-col gap-2", className)} aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton h-4 rounded" style={{ width: `${90 - ((i * 17) % 40)}%` }} />
      ))}
    </div>
  );
}

export function PageLoading({ label }: { label: string }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
        {Array.from({ length: 8 }, (_, i) => <div key={i} className="skeleton h-[58px] rounded-lg" />)}
      </div>
      <div className="panel p-4"><div className="text-muted text-[12px] mb-3">{label}</div><Skeleton rows={8} /></div>
    </div>
  );
}

export function ErrorNote({ title = "Could not load data", detail, onRetry }: { title?: string; detail?: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="panel p-4 border-down/40 flex flex-col gap-2 items-start">
      <div className="text-down font-medium">{title}</div>
      {detail && <div className="text-muted text-[12px]">{detail}</div>}
      {onRetry && <button className="btn" onClick={onRetry}>Try again</button>}
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { value: T; label: string; title?: string }[]; label?: string }) {
  return (
    <div className="inline-flex flex-wrap bg-panel2 border border-border rounded-md p-0.5" role="tablist" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={value === o.value}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={clsx("px-2.5 py-1 rounded text-[11.5px]", value === o.value ? "bg-panel text-text border border-border" : "text-muted hover:text-text border border-transparent")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange, label, title }: { checked: boolean; onChange: (v: boolean) => void; label: string; title?: string }) {
  return (
    <label className="inline-flex items-center gap-2 cursor-pointer select-none text-[12px]" title={title}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={clsx("relative w-8 h-[18px] rounded-full border transition-colors", checked ? "bg-accent/30 border-accent" : "bg-panel2 border-border")}
      >
        <span className={clsx("absolute top-[2px] w-3 h-3 rounded-full transition-all", checked ? "left-[16px] bg-accent" : "left-[2px] bg-muted")} />
      </button>
      {label}
    </label>
  );
}

export function Notice({ tone = "warn", children }: { tone?: "warn" | "down" | "accent"; children: React.ReactNode }) {
  return (
    <div className={clsx("text-[12px] rounded-md px-3 py-2 border", tone === "warn" && "border-warn/40 bg-warn/10 text-warn", tone === "down" && "border-down/40 bg-down/10 text-down", tone === "accent" && "border-accent/40 bg-accent/10 text-accent")}>
      {children}
    </div>
  );
}

export const tooltipStyle = { backgroundColor: "#0f1522", border: "1px solid #253047", borderRadius: 8, fontSize: 12 } as const;
export const axisTick = { fontSize: 10, fill: "#94a3b8" } as const;
export const gridStroke = "#1c2536";
