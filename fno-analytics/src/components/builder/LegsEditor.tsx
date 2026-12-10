"use client";
import clsx from "clsx";
import type { Chain } from "@/lib/types";
import type { Leg } from "@/lib/strategy/types";
import { fillLegFromChain, newLegId } from "@/lib/strategy/templates";
import { atmStrike } from "@/lib/analytics/oi";
import { useStore } from "@/store/useStore";
import { fmtNum } from "@/lib/format";
import { legValueAt } from "@/lib/strategy/payoff";

export function LegsEditor({ chain }: { chain: Chain }) {
  const legs = useStore((s) => s.legs);
  const updateLeg = useStore((s) => s.updateLeg);
  const removeLeg = useStore((s) => s.removeLeg);
  const addLeg = useStore((s) => s.addLeg);
  const clearLegs = useStore((s) => s.clearLegs);
  const whatIf = useStore((s) => s.whatIf);
  const strikes = chain.rows.map((r) => r.strike);
  const atm = atmStrike(chain.rows, chain.futures ?? chain.spot);

  const add = (instrument: Leg["instrument"]) => {
    const base: Leg = { id: newLegId(), instrument, side: "BUY", strike: atm, expiry: chain.expiry, lots: 1, price: 0, iv: 0 };
    addLeg(fillLegFromChain(base, chain));
  };
  const refill = (l: Leg, patch: Partial<Leg>) => {
    const merged = { ...l, ...patch };
    const filled = fillLegFromChain(merged, chain);
    updateLeg(l.id, { ...patch, price: filled.price, iv: filled.iv, strike: filled.strike });
  };
  const now = new Date();

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2 flex-wrap">
        <button className="btn" onClick={() => add("CE")}>+ Call</button>
        <button className="btn" onClick={() => add("PE")}>+ Put</button>
        <button className="btn" onClick={() => add("FUT")}>+ Future</button>
        <span className="text-muted text-[11px] ml-1">Prices/IV auto-fill from the chain; edit any cell.</span>
        {legs.length > 0 && <button className="btn ml-auto text-down" onClick={clearLegs}>Clear all</button>}
      </div>
      {legs.length === 0 ? (
        <div className="text-muted text-[12px] py-3">No legs yet — pick a template on the right, add a leg above, or click a price in the Option Chain tab.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr><th>Side</th><th>Type</th><th>Strike</th><th>Expiry</th><th>Lots</th><th>Qty</th><th>Entry</th><th>IV %</th><th>Theo now</th><th>P&amp;L</th><th></th></tr>
            </thead>
            <tbody>
              {legs.map((l) => {
                const theo = l.instrument === "FUT" ? chain.futures ?? chain.spot : legValueAt(l, chain.spot, now, 0, { ...whatIf, targetDays: 0 });
                const pnl = (l.side === "BUY" ? 1 : -1) * l.lots * chain.lotSize * (theo - l.price);
                return (
                  <tr key={l.id}>
                    <td>
                      <button className={clsx("chip", l.side === "BUY" ? "bg-up/20 text-up" : "bg-down/20 text-down")} onClick={() => updateLeg(l.id, { side: l.side === "BUY" ? "SELL" : "BUY" })}>{l.side}</button>
                    </td>
                    <td>
                      <select className="input" value={l.instrument} onChange={(e) => refill(l, { instrument: e.target.value as Leg["instrument"] })}>
                        <option>CE</option><option>PE</option><option>FUT</option>
                      </select>
                    </td>
                    <td>
                      {l.instrument === "FUT" ? <span className="text-muted">–</span> : (
                        <select className="input mono" value={l.strike} onChange={(e) => refill(l, { strike: Number(e.target.value) })}>
                          {strikes.map((k) => <option key={k} value={k}>{k}{k === atm ? " (ATM)" : ""}</option>)}
                        </select>
                      )}
                    </td>
                    <td>
                      <select className="input" value={l.expiry} onChange={(e) => refill(l, { expiry: e.target.value })}>
                        {chain.expiries.map((e) => <option key={e}>{e}</option>)}
                      </select>
                    </td>
                    <td><input className="input mono w-14 text-right" type="number" min={1} value={l.lots} onChange={(e) => updateLeg(l.id, { lots: Math.max(1, Number(e.target.value) || 1) })} /></td>
                    <td className="mono text-muted">{l.lots * chain.lotSize}</td>
                    <td><input className="input mono w-20 text-right" type="number" step={0.05} value={l.price} onChange={(e) => updateLeg(l.id, { price: Number(e.target.value) || 0 })} /></td>
                    <td>{l.instrument === "FUT" ? <span className="text-muted">–</span> : <input className="input mono w-16 text-right" type="number" step={0.1} value={l.iv} onChange={(e) => updateLeg(l.id, { iv: Number(e.target.value) || 0 })} />}</td>
                    <td className="mono">{fmtNum(theo)}</td>
                    <td className={clsx("mono", pnl > 0 ? "text-up" : pnl < 0 ? "text-down" : "text-muted")}>{fmtNum(pnl, 0)}</td>
                    <td><button className="text-muted hover:text-down" onClick={() => removeLeg(l.id)} title="Remove">✕</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
