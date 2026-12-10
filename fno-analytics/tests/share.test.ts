import { describe, expect, it } from "vitest";
import { decodeStrategy, encodeStrategy, legsToCsv } from "@/lib/share";
import type { Leg } from "@/lib/strategy/types";

const legs: Leg[] = [
  { id: "a", instrument: "CE", side: "SELL", strike: 26500, expiry: "29-Dec-2026", lots: 2, price: 61.5, iv: 13.2 },
  { id: "b", instrument: "FUT", side: "BUY", strike: 26180, expiry: "29-Dec-2026", lots: 1, price: 26180, iv: 0, disabled: true },
];
let n = 0;
const id = () => `id${n++}`;

describe("share links", () => {
  it("round-trips a strategy", () => {
    const back = decodeStrategy(encodeStrategy("NIFTY", legs), id)!;
    expect(back.symbol).toBe("NIFTY");
    const strip = (l: Leg) => ({ ...l, id: "", disabled: l.disabled || undefined });
    expect(back.legs.map(strip)).toEqual(legs.map(strip));
  });
  it("rejects malformed or hostile payloads", () => {
    expect(decodeStrategy("not-base64!!", id)).toBeUndefined();
    const evil = btoa(JSON.stringify({ v: 1, s: "<script>", l: [] }));
    expect(decodeStrategy(evil, id)).toBeUndefined();
    const badLeg = btoa(JSON.stringify({ v: 1, s: "NIFTY", l: [["CE", 1, 26000, "29-Dec-2026", 1e9, 10, 12, 0]] }));
    expect(decodeStrategy(badLeg, id)).toBeUndefined();
    expect(decodeStrategy("a".repeat(5000), id)).toBeUndefined();
  });
  it("exports CSV with quantities and neutralises formulas", () => {
    const csv = legsToCsv("NIFTY", 65, legs).split("\n");
    expect(csv[0]).toBe("symbol,side,instrument,strike,expiry,lots,quantity,entry_price,iv_pct,enabled");
    expect(csv[1]).toBe("NIFTY,SELL,CE,26500,29-Dec-2026,2,130,61.5,13.2,yes");
    expect(csv[2]).toContain(",no");
    expect(legsToCsv("=HYPERLINK", 1, legs).split("\n")[1].startsWith("'=HYPERLINK")).toBe(true);
  });
});

import { marketSession } from "@/lib/session";
describe("market session (IST)", () => {
  it("classifies pre-open, open, closed and weekend", () => {
    expect(marketSession(new Date("2026-12-10T03:35:00Z")).state).toBe("pre-open"); // 09:05 IST Thu
    expect(marketSession(new Date("2026-12-10T05:00:00Z")).state).toBe("open"); // 10:30 IST
    expect(marketSession(new Date("2026-12-10T10:05:00Z")).state).toBe("closed"); // 15:35 IST
    expect(marketSession(new Date("2026-12-12T05:00:00Z")).label).toContain("weekend"); // Saturday
  });
});
