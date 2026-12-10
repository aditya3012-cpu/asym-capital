import { describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import { promises as fs } from "node:fs";
import { constantMaturityIv, forwardVols, realisedVol, termPoint } from "@/lib/analytics/term";
import { enrichChain } from "@/lib/analytics/enrich";
import { sampleChain, sampleExpiries, sampleHistory } from "@/server/sample/generate";

describe("term structure", () => {
  it("30-day IV interpolates total variance and is flat outside the range", () => {
    const pts = [{ days: 10, atmIv: 12 }, { days: 40, atmIv: 15 }];
    const v30 = constantMaturityIv(pts, 30);
    const expected = Math.sqrt(((0.12 ** 2 * 10) + ((0.15 ** 2 * 40 - 0.12 ** 2 * 10) * 20) / 30) / 30) * 100;
    expect(v30).toBeCloseTo(expected, 10);
    expect(constantMaturityIv(pts, 5)).toBe(12);
    expect(constantMaturityIv(pts, 90)).toBe(15);
    expect(Number.isNaN(constantMaturityIv([], 30))).toBe(true);
  });
  it("forward vol between flat expiries equals the flat vol", () => {
    const f = forwardVols([{ expiry: "a", days: 7, atmIv: 14 }, { expiry: "b", days: 35, atmIv: 14 }]);
    expect(f[0].vol!).toBeCloseTo(14, 10);
  });
  it("realised vol of a constant-return series is ~0; of alternating ±1% is ~16%", () => {
    expect(realisedVol([100, 101, 102.01, 103.0301])).toBeCloseTo(0, 6);
    const alt = [100];
    for (let i = 0; i < 60; i++) alt.push(alt[i] * (i % 2 ? 0.99 : 1.01));
    expect(realisedVol(alt)).toBeGreaterThan(15);
    expect(realisedVol(alt)).toBeLessThan(17);
  });
  it("term point from a sample chain has a surface centred on ATM IV", () => {
    const now = new Date("2026-12-10T05:00:00Z");
    const c = enrichChain(sampleChain("NIFTY", sampleExpiries("NIFTY", now)[1], now), now);
    const p = termPoint(c, now);
    expect(p.surface["0"]).not.toBeNull();
    expect(Math.abs(p.surface["0"]! - p.atmIv)).toBeLessThan(0.5);
    expect(p.surface["-5"]!).toBeGreaterThan(p.surface["5"] ?? 0); // put skew
  });
  it("sample history spans a year of weekdays ending at today's spot", () => {
    const h = sampleHistory("NIFTY", new Date("2026-12-10T05:00:00Z"));
    expect(h.daily.length).toBe(252);
    for (const d of h.daily) expect([0, 6]).not.toContain(new Date(d.date + "T00:00:00Z").getUTCDay());
    expect(h.daily[h.daily.length - 1].date).toBe("2026-12-10");
  });
});

describe("history store", () => {
  it("keeps one daily row per IST date and spaces intraday points", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "fno-hist-"));
    process.env.FNO_DATA_DIR = dir;
    const { recordObservation, readHistory } = await import("@/server/history");
    const t0 = Date.parse("2026-12-10T04:00:00Z");
    await recordObservation("TESTSYM", { t: t0, spot: 100, atmIv30: 14 });
    await recordObservation("TESTSYM", { t: t0 + 30_000, spot: 101, atmIv30: 15 }); // < 2 min: no new intraday point
    await recordObservation("TESTSYM", { t: t0 + 5 * 60_000, spot: 102, atmIv30: 16 });
    await recordObservation("bad symbol!", { t: t0, spot: 1 });
    const h = await readHistory("TESTSYM");
    expect(h.daily).toEqual([{ date: "2026-12-10", spot: 102, atmIv: 16, pcr: undefined }]);
    expect(h.intraday.map((x) => x.spot)).toEqual([100, 102]);
  });
});
