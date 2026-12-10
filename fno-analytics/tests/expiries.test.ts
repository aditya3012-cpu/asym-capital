import { describe, expect, it } from "vitest";
import { enrichChain } from "@/lib/analytics/enrich";
import { buildupMatrix, expirySummaries } from "@/lib/analytics/expiries";
import { sampleChain, sampleExpiries } from "@/server/sample/generate";

const NOW = new Date("2026-12-10T05:30:00Z");
const R = 0.065;
const chains = sampleExpiries("NIFTY", NOW).slice(0, 4).map((e) => enrichChain(sampleChain("NIFTY", e, NOW), NOW, R));

describe("expiry-wise OI", () => {
  it("summarises every expiry with listed max-pain and wall strikes and OI shares summing to 100%", () => {
    const s = expirySummaries(chains, NOW);
    expect(s.map((x) => x.expiry)).toEqual(chains.map((c) => c.expiry));
    expect(s.reduce((a, x) => a + x.oiShare, 0)).toBeCloseTo(100, 6);
    s.forEach((x, i) => {
      const strikes = new Set(chains[i].rows.map((r) => r.strike));
      expect(strikes.has(x.maxPain)).toBe(true);
      expect(x.putWall === null || strikes.has(x.putWall)).toBe(true);
      expect(x.pcrOi).toBeGreaterThan(0);
      expect(x.days).toBeGreaterThan(0);
    });
    for (let i = 1; i < s.length; i++) expect(s[i].days).toBeGreaterThan(s[i - 1].days);
  });

  it("buildup matrix is strikes × expiries, centred on ATM, null where a strike is not listed", () => {
    const m = buildupMatrix(chains, 5);
    expect(m.strikes).toHaveLength(11);
    expect(m.cells).toHaveLength(11);
    for (const row of m.cells) expect(row).toHaveLength(chains.length);
    const trimmed = { ...chains[1], rows: chains[1].rows.filter((r) => r.strike !== m.strikes[0]) };
    const m2 = buildupMatrix([chains[0], trimmed], 5);
    expect(m2.cells[0][1]).toBeNull();
    expect(m2.cells[0][0]).not.toBeNull();
    expect(m.scale).toBeGreaterThan(0);
  });

  it("empty input gives an empty matrix", () => {
    expect(buildupMatrix([]).strikes).toEqual([]);
  });
});
