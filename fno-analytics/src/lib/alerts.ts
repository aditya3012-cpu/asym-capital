/**
 * Price / positioning alerts, evaluated in the browser on every data refresh. An alert fires once
 * when its condition first holds, then stays fired until re-armed, so a level that keeps being
 * crossed does not repeat the notification.
 */
export type AlertMetric = "spot" | "atmIv" | "pcr" | "pnl";
export type AlertOp = "above" | "below";

export interface PriceAlert {
  id: string;
  symbol: string;
  metric: AlertMetric;
  op: AlertOp;
  value: number;
  createdAt: number;
  firedAt?: number;
  /** Observed value when it fired. */
  firedValue?: number;
}

export interface AlertSnapshot {
  symbol: string;
  spot?: number;
  atmIv?: number;
  pcr?: number;
  /** Mark-to-market P&L of the builder position, when it is on this symbol. */
  pnl?: number;
}

export const METRIC_LABEL: Record<AlertMetric, string> = { spot: "Spot", atmIv: "ATM IV %", pcr: "PCR (OI)", pnl: "Strategy P&L ₹" };

export const MAX_ALERTS = 30;

/** Alerts that fire now: armed, on this symbol, with a finite observation that meets the condition. */
export function dueAlerts(alerts: PriceAlert[], snap: AlertSnapshot): { id: string; value: number }[] {
  const out: { id: string; value: number }[] = [];
  for (const a of alerts) {
    if (a.firedAt || a.symbol !== snap.symbol) continue;
    const v = snap[a.metric];
    if (v === undefined || !isFinite(v)) continue;
    if (a.op === "above" ? v >= a.value : v <= a.value) out.push({ id: a.id, value: v });
  }
  return out;
}

export function describeAlert(a: Pick<PriceAlert, "symbol" | "metric" | "op" | "value">): string {
  const v = a.metric === "pnl" ? `${a.value < 0 ? "−" : ""}₹${Math.abs(Math.round(a.value)).toLocaleString("en-IN")}` : a.metric === "spot" ? a.value.toLocaleString("en-IN") : String(a.value);
  return `${a.symbol} ${METRIC_LABEL[a.metric].replace(/ ₹| %/, "")} ${a.op} ${v}${a.metric === "atmIv" ? "%" : ""}`;
}

/** Validate alerts read back from storage. */
export function sanitizeAlerts(raw: unknown): PriceAlert[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((a): a is PriceAlert =>
      !!a && typeof a === "object" &&
      typeof (a as PriceAlert).id === "string" &&
      typeof (a as PriceAlert).symbol === "string" &&
      ["spot", "atmIv", "pcr", "pnl"].includes((a as PriceAlert).metric) &&
      ["above", "below"].includes((a as PriceAlert).op) &&
      isFinite(Number((a as PriceAlert).value)))
    .slice(0, MAX_ALERTS);
}
