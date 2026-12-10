"use client";
import clsx from "clsx";
import type { Chain, FuturesContract } from "@/lib/types";
import type { Leg } from "@/lib/strategy/types";
import { fillLegFromChain, newLegId } from "@/lib/strategy/templates";
import { atmStrike } from "@/lib/analytics/oi";
import { refPrice } from "@/lib/analytics/vol";
import { useStore } from "@/store/useStore";
import { fmtNum } from "@/lib/format";
import { bsmGreeks } from "@/lib/pricing/bsm";
import { yearsToExpiry } from "@/lib/pricing/black76";
import { DEFAULT_RATE } from "@/lib/constants";
import { legValueAt } from "@/lib/strategy/payoff";

export interface LegMarket {
  /** Chain for the leg's expiry when loaded (near and next expiry). */
  chainFor: (expiry: string) => Chain | undefined;
  futures?: FuturesContract[];
}

/** Liquidity flags for an option leg from its quote. */
export function legLiquidity(l: Leg, chain: Chain | undefined): { ok: boolean; reason?: string } {
  if (l.instrument === "FUT" || !chain) return { ok: true };
  const q = chain.rows.find((r) => r.strike === l.strike)?.[l.instrument];
  if (!q) return { ok: false, reason: "Strike not listed in the loaded chain" };
  if (!(q.ltp > 0)) return { ok: false, reason: "No traded price" };
  if (q.oi <= 0 && q.volume <= 0) return { ok: false, reason: "No open interest or volume" };
  if (q.bid > 0 && q.ask > 0) {
    const spread = (q.ask - q.bid) / ((q.ask + q.bid) / 2);
    if (spread > 0.1 && q.ask - q.bid > 1) return { ok: false, reason: `Wide bid-ask (${(spread * 100).toFixed(0)}%)` };
  }
  return { ok: true };
}

export function LegsEditor({ chain, market }: { chain: Chain; market: LegMarket }) {
  const legs = useStore((s) => s.legs);
  const updateLeg = useStore((s) => s.updateLeg);
  const removeLeg = useStore((s) => s.removeLeg);
  const addLeg = useStore((s) => s.addLeg);
  const setLegs = useStore((s) => s.setLegs);
  const clearLegs = useStore((s) => s.clearLegs);
  const whatIf = useStore((s) => s.whatIf);
  const strikes = chain.rows.map((r) => r.strike);
  const atm = atmStrike(chain.rows, refPrice(chain));
  const futExpiries = market.futures?.map((f) => f.expiry) ?? [];
  const carry = chain.carry ?? whatIf.rate / 100;
  const r = whatIf.rate / 100;
  const now = new Date();

  const fill = (l: Leg) => fillLegFromChain(l, market.chainFor(l.expiry) ?? chain, market.futures);

  const add = (instrument: Leg["instrument"]) => {
    const expiry = instrument === "FUT" ? futExpiries[0] ?? chain.expiry : chain.expiry;
    addLeg(fill({ id: newLegId(), instrument, side: "BUY", strike: atm, expiry, lots: 1, price: 0, iv: 0 }));
  };
  const refill = (l: Leg, patch: Partial<Leg>) => {
    let merged = { ...l, ...patch };
    // Switching between options and futures: move the leg to a valid expiry for its new type.
    if (patch.instrument) {
      if (patch.instrument === "FUT" && futExpiries.length && !futExpiries.includes(merged.expiry)) merged = { ...merged, expiry: futExpiries[0] };
      if (patch.instrument !== "FUT" && !chain.expiries.includes(merged.expiry)) merged = { ...merged, expiry: chain.expiry };
      if (patch.instrument !== "FUT" && l.instrument === "FUT") merged = { ...merged, strike: atm };
    }
    const filled = fill(merged);
    updateLeg(l.id, { ...patch, expiry: merged.expiry, price: filled.price, iv: filled.iv, strike: filled.strike });
  };
  const repriceAll = () => setLegs(legs.map((l) => fill(l)));

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2 flex-wrap">
        <button className="btn" onClick={() => add("CE")}>+ Call</button>
        <button className="btn" onClick={() => add("PE")}>+ Put</button>
        <button className="btn" onClick={() => add("FUT")}>+ Future</button>
        {legs.length > 0 && <button className="btn" onClick={repriceAll} title="Reset every entry price and IV to the current market">Reprice to market</button>}
        <span className="text-muted text-[11px] ml-1 hidden md:inline">Prices and IV fill from the chain; any cell can be edited.</span>
        {legs.length > 0 && <button className="btn ml-auto text-down" onClick={clearLegs}>Clear all</button>}
      </div>
      {legs.length === 0 ? (
        <div className="text-muted text-[12px] py-3">No legs yet. Pick a template, add a leg above, or click B / S on a price in the Option Chain.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th title="Include this leg in every calculation">On</th><th>Side</th><th>Type</th><th>Strike</th><th>Expiry</th><th>Lots</th><th>Qty</th><th>Entry</th><th>IV %</th><th>Theo now</th><th title="Position delta in units of the underlying">Δ (units)</th><th>P&amp;L</th><th></th>
              </tr>
            </thead>
            <tbody>
              {legs.map((l) => {
                const legChain = market.chainFor(l.expiry);
                const listedFut = l.instrument === "FUT" ? market.futures?.find((f) => f.expiry === l.expiry) : undefined;
                const theo = listedFut ? listedFut.ltp : legValueAt(l, chain.spot, now, 0, { ...whatIf, targetDays: 0, ivShift: 0 }, carry);
                const q = l.lots * chain.lotSize * (l.side === "BUY" ? 1 : -1);
                const pnl = q * (theo - l.price);
                const T = yearsToExpiry(l.expiry, now);
                const delta = l.instrument === "FUT" ? q * Math.exp(carry * T) : q * bsmGreeks(l.instrument, chain.spot, l.strike, T, r || DEFAULT_RATE, carry, Math.max(l.iv, 0.5) / 100).delta;
                const liq = legLiquidity(l, legChain);
                const expiries = l.instrument === "FUT" ? (futExpiries.length ? futExpiries : [l.expiry]) : chain.expiries;
                return (
                  <tr key={l.id} className={clsx(l.disabled && "opacity-45")}>
                    <td><input type="checkbox" aria-label="Include leg" checked={!l.disabled} onChange={(e) => updateLeg(l.id, { disabled: !e.target.checked })} /></td>
                    <td>
                      <button className={clsx("chip", l.side === "BUY" ? "bg-up/20 text-up" : "bg-down/20 text-down")} onClick={() => updateLeg(l.id, { side: l.side === "BUY" ? "SELL" : "BUY" })} title="Toggle buy / sell">{l.side}</button>
                    </td>
                    <td>
                      <select className="input" aria-label="Instrument" value={l.instrument} onChange={(e) => refill(l, { instrument: e.target.value as Leg["instrument"] })}>
                        <option>CE</option><option>PE</option><option>FUT</option>
                      </select>
                    </td>
                    <td>
                      {l.instrument === "FUT" ? <span className="text-muted">–</span> : (
                        <span className="inline-flex items-center gap-1">
                          <select className="input mono" aria-label="Strike" value={l.strike} onChange={(e) => refill(l, { strike: Number(e.target.value) })}>
                            {!strikes.includes(l.strike) && <option value={l.strike}>{l.strike}</option>}
                            {strikes.map((k) => <option key={k} value={k}>{k}{k === atm ? " (ATM)" : ""}</option>)}
                          </select>
                          {!liq.ok && <span className="chip bg-warn/15 text-warn" title={liq.reason}>!</span>}
                        </span>
                      )}
                    </td>
                    <td>
                      <select className="input" aria-label="Expiry" value={l.expiry} onChange={(e) => refill(l, { expiry: e.target.value })}>
                        {!expiries.includes(l.expiry) && <option value={l.expiry}>{l.expiry} (expired?)</option>}
                        {expiries.map((e) => <option key={e} value={e}>{e}</option>)}
                      </select>
                    </td>
                    <td><input className="input mono w-14 text-right" aria-label="Lots" type="number" min={1} max={1000} value={l.lots} onChange={(e) => updateLeg(l.id, { lots: Math.min(1000, Math.max(1, Math.round(Number(e.target.value)) || 1)) })} /></td>
                    <td className="mono text-muted">{l.lots * chain.lotSize}</td>
                    <td><input className="input mono w-20 text-right" aria-label="Entry price" type="number" min={0} step={0.05} value={l.price} onChange={(e) => updateLeg(l.id, { price: Math.max(0, Number(e.target.value) || 0) })} /></td>
                    <td>{l.instrument === "FUT" ? <span className="text-muted">–</span> : <input className="input mono w-16 text-right" aria-label="Implied volatility" type="number" min={0.5} max={300} step={0.1} value={l.iv} onChange={(e) => updateLeg(l.id, { iv: Math.min(300, Math.max(0, Number(e.target.value) || 0)) })} />}</td>
                    <td className="mono" title={legChain || listedFut ? "Market-consistent model value" : "Model value (no chain loaded for this expiry)"}>{fmtNum(theo)}</td>
                    <td className="mono text-muted">{fmtNum(delta, 0)}</td>
                    <td className={clsx("mono", pnl > 0 ? "text-up" : pnl < 0 ? "text-down" : "text-muted")}>{fmtNum(pnl, 0)}</td>
                    <td className="whitespace-nowrap">
                      <button className="text-muted hover:text-accent px-1" onClick={() => addLeg({ ...l, id: newLegId() })} title="Duplicate leg" aria-label="Duplicate leg">⧉</button>
                      <button className="text-muted hover:text-down px-1" onClick={() => removeLeg(l.id)} title="Remove leg" aria-label="Remove leg">✕</button>
                    </td>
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
