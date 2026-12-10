# F&O Research Terminal

An analysis-only workspace for Indian futures and options (NSE). It has a strategy builder with payoff and P&L graphs, an option chain with OI buildup labels, OI analytics, a futures dashboard and a market pulse page. It places no orders and needs no broker login.

## Run it

```bash
npm install
npm run dev          # http://localhost:3000
```

Run sample data only, with no NSE calls (for demos, weekends or offline use):

```bash
DATA_PROVIDER=sample npm run dev
```

Production build:

```bash
npm run build && npm start
```

Every panel shows a badge: **LIVE** (fresh from NSE), **CACHE** (recent NSE data) or **SAMPLE** (model-generated data used when NSE is unreachable).

## Pages

| Page | What it does |
| --- | --- |
| Strategy Builder | Multi-leg options and futures, 30 templates, editable entry price and IV per leg, calendar and diagonal legs. Payoff at expiry and on a target date, with breakevens, ±1σ/2σ bands and click-to-set target. Sliders for target date, IV shift, spot and rate. Shows max profit/loss, POP, reward:risk, net credit/debit, margin estimate, return on margin, MTM, net Greeks, Greeks-vs-spot charts and a payoff table. The optimizer ranks templates for a view and target. Strategies save locally. |
| Option Chain | CE/PE LTP, change, IV (solved from LTP), OI, OI change, volume, Greeks, bid/ask. Each cell gets a buildup dot (long/short buildup, short covering, long unwinding). Shows PCR, max pain, ATM IV, 25Δ skew, expected move and OI walls. Charts: OI, OI change, volume, IV smile, straddle. Click B or S on any price to add the leg to the builder. |
| OI Analytics | OI and change-in-OI by strike, support/resistance tables, max-pain curve, buildup tally for calls vs puts, biggest additions and unwinding, and a simple OI read (bullish, bearish or range). Intraday multi-strike OI, PCR-vs-spot and total CE/PE OI trends are recorded while the app is open. |
| Futures | Near/next/far ladder with basis, annualised cost of carry, OI change, buildup, rollover % and calendar spreads. F&O-universe buildup breadth, a price% vs OI% scatter, a sortable table and a sector roll-up. |
| Market Pulse | Indices and India VIX (with implied daily/weekly move), a NIFTY/BANKNIFTY options snapshot, buildup breadth gauge, gainers/losers and OI movers, FII/DII net cash flows, F&O ban list and sector indices. |

## Data

`src/server/nse/` calls the JSON endpoints behind nseindia.com: `option-chain-contract-info`, `option-chain-v3`, `quote-derivative`, `allIndices`, `equity-stockIndices`, `fiidiiTradeReact`, and the ban-list and lot-size CSVs. It sets up a browser-like session (headers plus a cookie bootstrap), throttles requests, retries, and caches in memory (20 s for chains, longer for slower data).

If NSE fails, a circuit breaker serves cache or sample data for 60 s, so pages never hang.

Known constraints:

- NSE often blocks cloud and datacentre IPs (Vercel, AWS). For live data, run the app on a machine in India (your laptop, or an Indian VPS).
- NSE changes these endpoints without notice. The parsers are defensive, but expect occasional fixes in `adapters.ts`.
- To use a broker feed instead (Dhan, Upstox, Fyers or Kite option-chain APIs), add an adapter next to `adapters.ts` and switch on `DATA_PROVIDER` in `src/server/data.ts`.

## Models

All in `src/lib/`, pure TypeScript, no dependencies:

- **Pricing**: Black-76 on the futures/forward price; implied vol by Newton with a bisection fallback; Greeks in rupee terms (theta per calendar day, vega per vol point).
- **Payoff**: legs settle at intrinsic on the nearest expiry. Later-expiry legs are repriced with Black-76, so calendars and diagonals are correct. The target-date curve reprices every leg at its remaining time and shifted IV.
- **POP**: probability mass where expiry P&L > 0, under a lognormal at ATM IV.
- **Margin**: SPAN-style approximation with 16 price/vol scenarios, a short-option minimum charge, ELM with a hedge benefit, a futures floor, and premium-only for long options. It is calibrated to published broker margins (Nov 2026), roughly: naked short NIFTY option 6–8% of notional, short straddle ~10%, iron condor ~3%, credit spread ~2%. It is an **estimate**: brokers differ by about ±15% and add expiry-day margins.
- **OI**: buildup = sign of price change × sign of OI change. Also PCR (OI, volume, OI-change), max pain, OI walls and rollover.

Contract defaults (Nov 2026): NIFTY lot 65 with weekly Tuesday expiry; BANKNIFTY 30, FINNIFTY 60, MIDCPNIFTY 120, each with monthly last-Tuesday expiry. Lot sizes refresh from NSE's `fo_mktlots.csv` when it is reachable.

## Limits

- Intraday OI trends exist only for the time the app has been open (stored in the browser for 8 hours). Persistent history needs a database (see roadmap).
- IV rank/percentile need a year of stored IV history and are not shown yet.
- POP and expected move assume lognormal prices; real tails are fatter.

## Roadmap

1. Persist chain snapshots (SQLite/Postgres) for full-day OI trends, IV history, IV rank/percentile and replay.
2. Participant-wise OI (FII/DII/Pro/Client) from NSE Clearing CSVs.
3. Volatility surface across expiries; BSE SENSEX chain.
4. EOD backtesting from NSE bhavcopy archives.
5. Broker API adapter for tick-accurate data.
