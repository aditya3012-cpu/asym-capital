import { describe, expect, it } from "vitest";
import { parseParticipantCsv, participantViews, recentTradingDates } from "@/lib/analytics/participants";
import { expiryCalendar, isMonthlyExpiry } from "@/lib/analytics/calendar";
import { sampleParticipantOi } from "@/server/sample/generate";

// Layout of NSE Clearing's fao_participant_oi file, including its stray tab characters in headers.
const CSV = `"Participant wise Open Interest (no. of contracts) in Equity Derivatives as on Dec 09, 2026"
Client Type,Future Index Long,Future Index Short,Future Stock Long,Future Stock Short\t,Option Index Call Long,Option Index Put Long,Option Index Call Short,Option Index Put Short,Option Stock Call Long,Option Stock Put Long,Option Stock Call Short,Option Stock Put Short,Total Long Contracts\t,Total Short Contracts
Client,200000,130000,2400000,360000,2600000,2300000,1900000,1800000,400000,120000,150000,90000,0,0
DII,4000,95000,160000,2600000,0,2000,0,0,0,0,0,0,0,0
FII,100000,260000,2700000,1500000,650000,600000,520000,560000,160000,50000,130000,40000,0,0
Pro,90000,"70,000",550000,1600000,1400000,1500000,2200000,2000000,200000,100000,400000,140000,0,0
TOTAL,394000,555000,5810000,6060000,4650000,4402000,4620000,4360000,760000,270000,680000,270000,0,0
`;

describe("participant-wise OI", () => {
  it("parses NSE's CSV by header name, including quoted thousands", () => {
    const d = parseParticipantCsv(CSV, "09-Dec-2026");
    expect(d.rows.map((r) => r.participant)).toEqual(["Client", "DII", "FII", "Pro"]);
    const fii = d.rows.find((r) => r.participant === "FII")!;
    expect(fii.futIdxLong).toBe(100000);
    expect(fii.futStkShort).toBe(1500000);
    expect(fii.optIdxPutShort).toBe(560000);
    expect(d.rows.find((r) => r.participant === "Pro")!.futIdxShort).toBe(70000);
  });

  it("rejects files without the header or the participant rows", () => {
    expect(() => parseParticipantCsv("<html>Not found</html>", "x")).toThrow();
    expect(() => parseParticipantCsv(CSV.split("\n").slice(0, 3).join("\n"), "x")).toThrow();
  });

  it("derives net positions, long share, option stance and day changes", () => {
    const today = parseParticipantCsv(CSV, "09-Dec-2026");
    const prevCsv = CSV.replace("FII,100000,260000", "FII,120000,250000");
    const prev = parseParticipantCsv(prevCsv, "08-Dec-2026");
    const v = participantViews(today, prev);
    const fii = v.find((x) => x.participant === "FII")!;
    expect(fii.futIdxNet).toBe(-160000);
    expect(fii.futIdxLongPct).toBeCloseTo((100000 / 360000) * 100, 6);
    expect(fii.idxCallNet).toBe(130000);
    expect(fii.idxPutNet).toBe(40000);
    expect(fii.idxOptionStance).toBe(90000);
    expect(fii.futIdxNetChange).toBe(-160000 - (120000 - 250000));
    expect(participantViews(today)[0].futIdxNetChange).toBeNull();
    // Every long has a short: index futures net across participants sums to zero in the real file.
    const sample = sampleParticipantOi(new Date("2026-12-10T12:00:00Z"));
    expect(sample.today.rows).toHaveLength(4);
    for (const day of [sample.today, sample.prev!]) {
      const views = participantViews(day);
      expect(views.reduce((a, x) => a + x.futIdxNet, 0)).toBe(0);
      expect(views.reduce((a, x) => a + x.idxCallNet + x.idxPutNet, 0)).toBe(0);
    }
  });

  it("walks back over weekdays in IST for file dates", () => {
    // Monday 14 Dec 2026, 02:00 IST → Monday itself, then Friday 11 Dec.
    const d = recentTradingDates(new Date("2026-12-13T20:30:00Z"), 2);
    expect(d.map((x) => x.file)).toEqual(["14122026", "11122026"]);
    expect(d[1].label).toBe("11-Dec-2026");
  });
});

describe("expiry calendar", () => {
  it("tags monthly expiries as the last weekday of the month", () => {
    expect(isMonthlyExpiry("29-Dec-2026")).toBe(true);
    expect(isMonthlyExpiry("22-Dec-2026")).toBe(false);
    expect(isMonthlyExpiry("26-Jan-2027")).toBe(true);
    expect(isMonthlyExpiry("bad")).toBe(false);
  });

  it("merges symbols by date, drops past expiries and sorts nearest first", () => {
    const now = new Date("2026-12-15T12:00:00Z"); // after the 15-Dec expiry in IST evening, same date
    const ev = expiryCalendar({
      NIFTY: ["08-Dec-2026", "15-Dec-2026", "22-Dec-2026", "29-Dec-2026"],
      BANKNIFTY: ["29-Dec-2026", "26-Jan-2027"],
    }, now);
    expect(ev.map((e) => e.expiry)).toEqual(["15-Dec-2026", "22-Dec-2026", "29-Dec-2026", "26-Jan-2027"]);
    expect(ev[0].days).toBe(0);
    const m = ev.find((e) => e.expiry === "29-Dec-2026")!;
    expect(m.symbols.map((s) => s.symbol).sort()).toEqual(["BANKNIFTY", "NIFTY"]);
    expect(m.symbols.every((s) => s.kind === "monthly")).toBe(true);
    expect(m.weekday).toBe("Tue");
    expect(expiryCalendar({ NIFTY: ["15-Dec-2026"] }, now, 0)).toEqual([]);
  });
});
