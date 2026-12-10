"use client";
import { fmtINR } from "@/lib/format";
import type { ChargeBreakdown } from "@/lib/charges";

const ROWS: [keyof ChargeBreakdown, string][] = [
  ["brokerage", "Brokerage"],
  ["stt", "STT"],
  ["exchange", "Exchange txn"],
  ["sebi", "SEBI fee"],
  ["stamp", "Stamp duty"],
  ["gst", "GST (18%)"],
];

export function ChargesCard({ entry, exit, roundTrip }: { entry: ChargeBreakdown; exit: ChargeBreakdown; roundTrip: ChargeBreakdown }) {
  return (
    <div className="flex flex-col gap-1">
      <table className="tbl text-[11.5px]">
        <thead><tr><th>Charge</th><th>Entry</th><th>Exit</th><th>Total</th></tr></thead>
        <tbody>
          {ROWS.map(([k, label]) => (
            <tr key={k}><td>{label}</td><td className="mono">{fmtINR(entry[k], 2)}</td><td className="mono">{fmtINR(exit[k], 2)}</td><td className="mono">{fmtINR(roundTrip[k], 2)}</td></tr>
          ))}
          <tr className="font-semibold"><td>Total</td><td className="mono">{fmtINR(entry.total, 2)}</td><td className="mono">{fmtINR(exit.total, 2)}</td><td className="mono text-warn">{fmtINR(roundTrip.total, 2)}</td></tr>
        </tbody>
      </table>
      <div className="text-[10.5px] text-muted leading-snug">
        Exit assumes every leg is closed at today&apos;s model value; options left to expire worthless cost nothing to exit.
        STT 0.15% of option premium / 0.05% of futures value on the sell side (Finance Act 2026); exchange, SEBI, stamp and GST per NSE schedules.
      </div>
    </div>
  );
}
