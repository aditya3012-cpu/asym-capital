"use client";
import clsx from "clsx";

export function Panel({ title, right, children, className }: { title?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={clsx("panel p-3 flex flex-col gap-2 min-w-0", className)}>
      {(title || right) && (
        <header className="flex items-center justify-between gap-2">
          <h3 className="text-[12px] uppercase tracking-wide text-muted font-medium">{title}</h3>
          <div className="flex items-center gap-2">{right}</div>
        </header>
      )}
      {children}
    </section>
  );
}

export function Metric({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: "up" | "down" | "muted" | "accent" }) {
  return (
    <div className="bg-panel2 border border-border rounded-lg px-3 py-2 min-w-[110px]">
      <div className="text-[10.5px] uppercase tracking-wide text-muted">{label}</div>
      <div className={clsx("mono text-[15px] font-semibold leading-tight mt-0.5", tone === "up" && "text-up", tone === "down" && "text-down", tone === "muted" && "text-muted", tone === "accent" && "text-accent")}>{value}</div>
      {sub && <div className="text-[10.5px] text-muted mt-0.5">{sub}</div>}
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="text-muted text-center py-8 text-[12.5px]">{children}</div>;
}

export function Tabs<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }) {
  return (
    <div className="inline-flex bg-panel2 border border-border rounded-md p-0.5">
      {options.map((o) => (
        <button key={o.value} onClick={() => onChange(o.value)} className={clsx("px-2.5 py-1 rounded text-[11.5px]", value === o.value ? "bg-panel text-text border border-border" : "text-muted hover:text-text")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export const tooltipStyle = { backgroundColor: "#0f1522", border: "1px solid #1f2937", borderRadius: 8, fontSize: 12 } as const;
