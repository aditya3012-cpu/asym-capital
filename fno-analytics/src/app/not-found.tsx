import Link from "next/link";

export default function NotFound() {
  return (
    <div className="panel p-6 max-w-xl mx-auto mt-10 flex flex-col gap-3">
      <h2 className="text-[15px] font-semibold">Page not found</h2>
      <p className="text-[12.5px] text-muted">There is no view at this address. The terminal has Strategy Builder, Option Chain, OI &amp; Gamma, Volatility, Futures and Market Pulse.</p>
      <div><Link className="btn btn-accent" href="/builder">Open the strategy builder</Link></div>
    </div>
  );
}
