import { describe, expect, it } from "vitest";
import { runBacktest, type BacktestParams, type BacktestPoint } from "@/lib/strategy/backtest";
import { TEMPLATES } from "@/lib/strategy/templates";

const T = (id: string) => TEMPLATES.find((t) => t.id === id)!;

/** Weekday sessions from a start date. */
function series(n: number, spotAt: (i: number) => number, iv = 14, start = "2026-01-05"): BacktestPoint[] {
  const out: BacktestPoint[] = [];
  const d = new Date(`${start}T00:00:00Z`);
  while (out.length < n) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) out.push({ date: d.toISOString().slice(0, 10), spot: spotAt(out.length), atmIv: iv });
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

const base = (id: string, extra: Partial<BacktestParams> = {}): BacktestParams => ({
  template: T(id), dte: 7, width: 1, lotSize: 75, strikeStep: 50, isIndex: true, ratePct: 6.5, brokeragePerOrder: 20, ...extra,
});

describe("runBacktest", () => {
  it("short straddle at a constant spot keeps about the credit, less charges", () => {
    const pts = series(60, () => 24000);
    const r = runBacktest(pts, base("short-straddle"));
    expect(r.skipped).toBeNull();
    expect(r.trades.length).toBeGreaterThan(5);
    for (const t of r.trades) {
      expect(t.reason).toBe("expiry");
      expect(t.premium).toBeGreaterThan(0);
      // Spot sits on the strike at expiry, so both legs expire worthless.
      expect(t.grossPnl).toBeCloseTo(t.premium, 0);
      expect(t.charges).toBeGreaterThan(0);
      expect(t.pnl).toBeCloseTo(t.premium - t.charges, 0);
    }
    expect(r.stats.winRate).toBe(100);
  });

  it("trades never overlap and settle on or after their expiry", () => {
    const pts = series(120, (i) => 24000 + 300 * Math.sin(i / 5));
    const r = runBacktest(pts, base("iron-condor", { dte: 14, gapSessions: 1 }));
    expect(r.trades.length).toBeGreaterThan(3);
    for (let k = 0; k < r.trades.length; k++) {
      const t = r.trades[k];
      expect(t.exitDate > t.entryDate).toBe(true);
      if (t.reason === "expiry") {
        const exp = new Date(`${t.exitDate}T10:00:00Z`).getTime();
        const due = new Date(`${t.entryDate}T10:00:00Z`).getTime() + 14 * 86400000;
        expect(exp).toBeGreaterThanOrEqual(due);
      }
      if (k > 0) expect(t.entryDate > r.trades[k - 1].exitDate).toBe(true); // gap of one session
    }
    expect(r.equity.length).toBe(r.trades.length);
    expect(r.equity.at(-1)!.equity).toBeCloseTo(r.stats.total, -1);
    expect(r.stats.maxDrawdown).toBeGreaterThanOrEqual(0);
  });

  it("take-profit closes credit trades early when the market sits still", () => {
    const pts = series(60, () => 24000);
    const r = runBacktest(pts, base("iron-condor", { dte: 14, takeProfitPct: 30 }));
    expect(r.trades.some((t) => t.reason === "target")).toBe(true);
    for (const t of r.trades.filter((x) => x.reason === "target")) {
      const held = (Date.parse(t.exitDate) - Date.parse(t.entryDate)) / 86400000;
      expect(held).toBeLessThan(14); // closed before expiry
      expect(t.grossPnl).toBeGreaterThan(0);
    }
  });

  it("stop-loss closes a short straddle on a crash", () => {
    const pts = series(40, (i) => (i < 2 ? 24000 : 24000 * (1 - 0.02 * (i - 1))));
    const r = runBacktest(pts, base("short-straddle", { dte: 14, stopMultiple: 1 }));
    expect(r.trades[0].reason).toBe("stop");
    expect(r.trades[0].grossPnl).toBeLessThan(-r.trades[0].premium * 0.99);
  });

  it("long straddle loses about the debit when nothing moves", () => {
    const r = runBacktest(series(30, () => 24000), base("long-straddle"));
    for (const t of r.trades) {
      expect(t.premium).toBeLessThan(0);
      expect(t.grossPnl).toBeCloseTo(t.premium, 0);
    }
  });

  it("skips multi-expiry templates and short histories", () => {
    expect(runBacktest(series(60, () => 24000), base("calendar-call")).skipped).toMatch(/second expiry/);
    expect(runBacktest(series(5, () => 24000), base("short-straddle")).skipped).toMatch(/Not enough/);
    expect(runBacktest(series(12, () => 24000), base("short-straddle", { dte: 60 })).skipped).toMatch(/No trade/);
  });
});
