import type { FuturesLadder } from "../types";
import { daysToExpiry } from "../pricing/black76";
import { classifyBuildup } from "./oi";

export function futuresAnalytics(ladder: FuturesLadder) {
  const contracts = ladder.contracts.map((c) => {
    const days = daysToExpiry(c.expiry);
    const basis = c.ltp - ladder.spot;
    const basisPct = (basis / ladder.spot) * 100;
    const carryAnnual = days > 0.5 ? (Math.log(c.ltp / ladder.spot) * 365) / days * 100 : 0;
    const oiPrev = c.oi - c.oiChange;
    const oiPct = oiPrev > 0 ? (c.oiChange / oiPrev) * 100 : 0;
    return {
      ...c,
      days,
      basis,
      basisPct,
      carryAnnual,
      oiPct,
      buildup: classifyBuildup(c.pctChange, oiPct),
    };
  });
  const totalOI = contracts.reduce((a, c) => a + c.oi, 0);
  const rollover = totalOI > 0 && contracts.length > 1 ? ((totalOI - contracts[0].oi) / totalOI) * 100 : 0;
  const spreads = contracts.slice(1).map((c, i) => ({
    pair: `${contracts[i].expiry} → ${c.expiry}`,
    spread: c.ltp - contracts[i].ltp,
    spreadPct: ((c.ltp - contracts[i].ltp) / contracts[i].ltp) * 100,
  }));
  return { contracts, rollover, spreads, totalOI };
}
