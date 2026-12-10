"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { useStore } from "@/store/useStore";
import { atmIV } from "@/lib/analytics/vol";
import { pcr } from "@/lib/analytics/oi";
import { pnlAtTarget } from "@/lib/strategy/payoff";
import { describeAlert, dueAlerts, MAX_ALERTS, METRIC_LABEL, type AlertMetric, type AlertOp, type AlertSnapshot } from "@/lib/alerts";
import { fmtNum, fmtTime } from "@/lib/format";
import type { Chain } from "@/lib/types";

/**
 * Header bell: create alerts on spot, ATM IV, PCR or the builder position's P&L, and check them on
 * every chain refresh. Fired alerts show a toast and, if allowed, a browser notification.
 */
export function AlertsControl({ chain }: { chain?: Chain }) {
  const alerts = useStore((s) => s.alerts);
  const addAlert = useStore((s) => s.addAlert);
  const removeAlert = useStore((s) => s.removeAlert);
  const markFired = useStore((s) => s.markAlertsFired);
  const rearm = useStore((s) => s.rearmAlert);
  const legs = useStore((s) => s.legs);
  const rate = useStore((s) => s.whatIf.rate);
  const symbol = useStore((s) => s.symbol);
  const [open, setOpen] = useState(false);
  const [toasts, setToasts] = useState<string[]>([]);
  const [metric, setMetric] = useState<AlertMetric>("spot");
  const [op, setOp] = useState<AlertOp>("above");
  const [value, setValue] = useState("");
  const boxRef = useRef<HTMLDivElement>(null);

  const snap = useMemo<AlertSnapshot | undefined>(() => {
    if (!chain || chain.symbol !== symbol) return undefined;
    const iv = atmIV(chain);
    const p = pcr(chain).oi;
    const live = legs.filter((l) => !l.disabled && l.lots > 0);
    const pnl = live.length ? pnlAtTarget({ symbol: chain.symbol, lotSize: chain.lotSize, legs, carry: chain.carry }, chain.spot, new Date(chain.asOf), { targetDays: 0, ivShift: 0, rate }) : undefined;
    return { symbol: chain.symbol, spot: chain.spot, atmIv: isFinite(iv) ? iv : undefined, pcr: isFinite(p) ? p : undefined, pnl };
  }, [chain, symbol, legs, rate]);

  // Check on every refresh.
  useEffect(() => {
    if (!snap) return;
    const due = dueAlerts(alerts, snap);
    if (!due.length) return;
    markFired(due);
    const msgs = due.map((d) => {
      const a = alerts.find((x) => x.id === d.id)!;
      return `${describeAlert(a)} — now ${a.metric === "pnl" ? "₹" + Math.round(d.value).toLocaleString("en-IN") : fmtNum(d.value)}`;
    });
    queueMicrotask(() => setToasts((t) => [...t, ...msgs].slice(-4)));
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      for (const m of msgs) { try { new Notification("F&O alert", { body: m }); } catch { /* some browsers only allow it from a service worker */ } }
    }
  }, [snap, alerts, markFired]);

  useEffect(() => {
    if (!toasts.length) return;
    const id = setTimeout(() => setToasts((t) => t.slice(1)), 8000);
    return () => clearTimeout(id);
  }, [toasts]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const armed = alerts.filter((a) => !a.firedAt).length;
  const fired = alerts.filter((a) => a.firedAt).length;
  const current = snap?.[metric];
  const num = Number(value);
  const canAdd = value.trim() !== "" && isFinite(num) && alerts.length < MAX_ALERTS && (metric !== "pnl" || legs.length > 0);

  const submit = () => {
    if (!canAdd) return;
    addAlert({ symbol, metric, op, value: num });
    setValue("");
    if (typeof Notification !== "undefined" && Notification.permission === "default") void Notification.requestPermission().catch(() => undefined);
  };

  return (
    <div className="relative" ref={boxRef}>
      <button className={clsx("btn flex items-center gap-1.5", fired > 0 && "!border-warn text-warn")} onClick={() => setOpen((o) => !o)} aria-haspopup="dialog" aria-expanded={open} title="Price, IV, PCR and P&L alerts">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
        <span className="text-[11.5px]">Alerts{armed + fired > 0 ? ` ${armed}` : ""}</span>
        {fired > 0 && <span className="chip bg-warn/20 text-warn !py-0">{fired} fired</span>}
      </button>
      {open && (
        <div role="dialog" aria-label="Alerts" className="panel absolute right-0 mt-1 w-[min(92vw,380px)] z-50 shadow-2xl p-3 flex flex-col gap-2">
          <div className="text-[12px] font-semibold">New alert on {symbol}</div>
          <div className="flex flex-wrap items-center gap-1.5">
            <select aria-label="Metric" className="input" value={metric} onChange={(e) => setMetric(e.target.value as AlertMetric)}>
              {(Object.keys(METRIC_LABEL) as AlertMetric[]).map((m) => <option key={m} value={m}>{METRIC_LABEL[m]}</option>)}
            </select>
            <select aria-label="Condition" className="input" value={op} onChange={(e) => setOp(e.target.value as AlertOp)}>
              <option value="above">at or above</option>
              <option value="below">at or below</option>
            </select>
            <input aria-label="Level" className="input mono w-24" type="number" inputMode="decimal" placeholder={current !== undefined ? fmtNum(current, metric === "pcr" ? 2 : 0).replace(/,/g, "") : "level"} value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") submit(); }} />
            <button className="btn btn-accent" disabled={!canAdd} onClick={submit}>Add</button>
          </div>
          <div className="text-[11px] text-muted">
            Now: {current !== undefined ? (metric === "pnl" ? `₹${Math.round(current).toLocaleString("en-IN")}` : fmtNum(current, 2)) : metric === "pnl" ? "build a position first" : "–"}. Alerts are checked while this app is open on that symbol (every data refresh), and fire once until re-armed.
          </div>
          <ul className="flex flex-col divide-y divide-border max-h-[40vh] overflow-auto">
            {alerts.length === 0 && <li className="py-2 text-[12px] text-muted">No alerts yet.</li>}
            {alerts.map((a) => (
              <li key={a.id} className="py-1.5 flex items-center gap-2 text-[12px]">
                <span className={clsx("w-1.5 h-1.5 rounded-full shrink-0", a.firedAt ? "bg-warn" : "bg-up")} aria-hidden />
                <span className="flex-1 min-w-0">
                  <span className="mono">{describeAlert(a)}</span>
                  {a.firedAt && <span className="block text-[10.5px] text-warn">fired {fmtTime(new Date(a.firedAt).toISOString())}{a.firedValue !== undefined ? ` at ${fmtNum(a.firedValue)}` : ""}</span>}
                </span>
                {a.firedAt && <button className="btn !min-h-0 !py-0.5" onClick={() => rearm(a.id)}>Re-arm</button>}
                <button className="btn !min-h-0 !py-0.5" aria-label={`Delete alert ${describeAlert(a)}`} onClick={() => removeAlert(a.id)}>✕</button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2" role="status" aria-live="polite">
          {toasts.map((t, i) => (
            <div key={i + t} className="panel px-3 py-2 text-[12px] border-warn shadow-xl flex items-center gap-2">
              <span className="text-warn font-semibold">Alert</span><span>{t}</span>
              <button className="text-muted ml-1" aria-label="Dismiss" onClick={() => setToasts((x) => x.filter((_, j) => j !== i))}>✕</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
