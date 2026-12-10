import { describe, expect, it } from "vitest";
import { describeAlert, dueAlerts, sanitizeAlerts, type PriceAlert } from "@/lib/alerts";

const A = (p: Partial<PriceAlert>): PriceAlert => ({ id: "a", symbol: "NIFTY", metric: "spot", op: "above", value: 26000, createdAt: 0, ...p });

describe("alerts", () => {
  it("fires on the condition, inclusive of the level", () => {
    expect(dueAlerts([A({})], { symbol: "NIFTY", spot: 26000 })).toEqual([{ id: "a", value: 26000 }]);
    expect(dueAlerts([A({})], { symbol: "NIFTY", spot: 25999 })).toEqual([]);
    expect(dueAlerts([A({ op: "below", value: 0.8, metric: "pcr" })], { symbol: "NIFTY", pcr: 0.75 })).toHaveLength(1);
  });

  it("ignores other symbols, fired alerts and missing or non-finite observations", () => {
    expect(dueAlerts([A({ symbol: "BANKNIFTY" })], { symbol: "NIFTY", spot: 30000 })).toEqual([]);
    expect(dueAlerts([A({ firedAt: 1 })], { symbol: "NIFTY", spot: 30000 })).toEqual([]);
    expect(dueAlerts([A({ metric: "pnl" })], { symbol: "NIFTY", spot: 30000 })).toEqual([]);
    expect(dueAlerts([A({ metric: "atmIv", value: 10 })], { symbol: "NIFTY", atmIv: NaN })).toEqual([]);
  });

  it("P&L alerts work for losses", () => {
    expect(dueAlerts([A({ metric: "pnl", op: "below", value: -5000 })], { symbol: "NIFTY", pnl: -7200 })).toEqual([{ id: "a", value: -7200 }]);
  });

  it("describes alerts readably", () => {
    expect(describeAlert(A({ metric: "atmIv", value: 18 }))).toBe("NIFTY ATM IV above 18%");
    expect(describeAlert(A({ metric: "pnl", op: "below", value: -5000 }))).toBe("NIFTY Strategy P&L below −₹5,000");
  });

  it("drops malformed alerts read back from storage", () => {
    const raw = [A({}), { id: 1 }, null, A({ metric: "volume" as never }), A({ value: "x" as never }), "junk"];
    expect(sanitizeAlerts(raw)).toHaveLength(1);
    expect(sanitizeAlerts("nope")).toEqual([]);
  });
});
