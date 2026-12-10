export function fmtNum(n: number | undefined | null, d = 2): string {
  if (n === undefined || n === null || !isFinite(n)) return "–";
  return n.toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function fmtInt(n: number | undefined | null): string {
  if (n === undefined || n === null || !isFinite(n)) return "–";
  return Math.round(n).toLocaleString("en-IN");
}

/** Indian compact: 1.2L, 3.4Cr */
export function fmtCompact(n: number | undefined | null, d = 1): string {
  if (n === undefined || n === null || !isFinite(n)) return "–";
  const a = Math.abs(n);
  const s = n < 0 ? "-" : "";
  if (a >= 1e12) return `${s}${(a / 1e12).toFixed(d)}L Cr`;
  if (a >= 1e7) return `${s}${(a / 1e7).toFixed(d)}Cr`;
  if (a >= 1e5) return `${s}${(a / 1e5).toFixed(d)}L`;
  if (a >= 1e3) return `${s}${(a / 1e3).toFixed(d)}K`;
  return `${s}${a.toFixed(0)}`;
}

export function fmtINR(n: number | "Unlimited" | undefined | null, d = 0): string {
  if (n === "Unlimited") return "Unlimited";
  if (n === undefined || n === null || !isFinite(n)) return "–";
  const sign = n < 0 ? "-" : "";
  return `${sign}₹${Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
}

export function fmtPct(n: number | undefined | null, d = 2, sign = true): string {
  if (n === undefined || n === null || !isFinite(n)) return "–";
  return `${sign && n > 0 ? "+" : ""}${n.toFixed(d)}%`;
}

export function signClass(n: number | undefined | null): string {
  if (n === undefined || n === null || !isFinite(n) || n === 0) return "text-muted";
  return n > 0 ? "text-up" : "text-down";
}

export function fmtTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "Asia/Kolkata" });
}

export const BUILDUP_COLORS: Record<string, string> = {
  "Long Buildup": "#22c55e",
  "Short Buildup": "#ef4444",
  "Short Covering": "#38bdf8",
  "Long Unwinding": "#f59e0b",
  Neutral: "#6b7280",
};
