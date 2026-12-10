"use client";
import clsx from "clsx";
import { Panel } from "@/components/ui";
import { fmtINR, fmtNum } from "@/lib/format";
import type { Adjustment, Snapshot } from "@/lib/strategy/adjust";
import type { Leg } from "@/lib/strategy/types";

const loss = (v: Snapshot["maxLoss"]) => (v === "Unlimited" ? "Unlimited" : fmtINR(v));

function Delta({ label, a, b, better }: { label: string; a: string; b: string; better?: boolean | null }) {
  return (
    <div className="flex flex-col">
      <span className="text-[10px] uppercase text-muted">{label}</span>
      <span className="mono text-[11.5px]">
        <span className="text-muted">{a}</span> → <span className={clsx(better === true && "text-up", better === false && "text-down")}>{b}</span>
      </span>
    </div>
  );
}

/** Repair suggestions with before/after risk numbers and a one-click apply. */
export function AdjustmentsPanel({ items, onApply, onUndo }: { items: Adjustment[]; onApply: (legs: Leg[]) => void; onUndo?: () => void }) {
  if (!items.length && !onUndo) return null;
  return (
    <Panel title="Adjustment ideas" subtitle="Rule-based suggestions for the position as it stands now. Applying one adds legs; closed legs stay listed with an opposite leg so realised P&L is kept." right={onUndo && <button className="btn" onClick={onUndo}>Undo last adjustment</button>}>
      {!items.length && <div className="text-[12px] text-muted">No further adjustments suggested.</div>}
      <ul className="flex flex-col gap-2">
        {items.map((a) => {
          const ml = (x: Snapshot) => (x.maxLoss === "Unlimited" ? -Infinity : x.maxLoss);
          return (
            <li key={a.id} className="bg-panel2 border border-border rounded-lg p-2.5 flex flex-col gap-2 md:flex-row md:items-center md:gap-4">
              <div className="flex-1 min-w-0">
                <div className="text-[12.5px] font-semibold">{a.title}</div>
                <div className="text-[11.5px] text-muted">{a.why}</div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-1 shrink-0">
                <Delta label="Max loss" a={loss(a.before.maxLoss)} b={loss(a.after.maxLoss)} better={ml(a.after) === ml(a.before) ? null : ml(a.after) > ml(a.before)} />
                <Delta label="POP" a={`${fmtNum(a.before.pop, 0)}%`} b={`${fmtNum(a.after.pop, 0)}%`} better={Math.abs(a.after.pop - a.before.pop) < 0.5 ? null : a.after.pop > a.before.pop} />
                <Delta label="Delta" a={fmtNum(a.before.delta, 0)} b={fmtNum(a.after.delta, 0)} better={Math.abs(Math.abs(a.after.delta) - Math.abs(a.before.delta)) < 1 ? null : Math.abs(a.after.delta) < Math.abs(a.before.delta)} />
                <Delta label="Margin" a={fmtINR(a.before.margin)} b={fmtINR(a.after.margin)} better={Math.abs(a.after.margin - a.before.margin) < 1 ? null : a.after.margin < a.before.margin} />
              </div>
              <button className="btn btn-accent shrink-0" onClick={() => onApply(a.legsAfter)}>Apply</button>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
