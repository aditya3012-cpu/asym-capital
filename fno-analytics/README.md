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
| Strategy Builder | Multi-leg options and futures, 30+ templates grouped by view, calendar and diagonal legs, per-leg enable/duplicate/reprice-to-market. Payoff at expiry and on a target date with breakevens and ±1σ/2σ bands; scenario heatmap (spot × days); Greeks including vanna, volga and charm. Metrics: max profit/loss, lognormal and smile-implied POP, P(max profit), expected value, reward:risk, SPAN-style margin with hedge benefit and expiry-day ELM, return on margin, full charges (STT, exchange, SEBI, stamp, GST, brokerage). Risk warnings flag unlimited loss, illiquid or expired legs, ban-list names and sample data. The optimizer ranks templates by view, objective, defined-risk filter and max-loss budget. Strategies save locally and share as a link, CSV or JSON. |
| Option Chain | CE/PE LTP, change, IV (solved from mid against the chain's forward), OI, OI change, volume, Greeks, bid/ask, buildup dots. PCR, max pain, ATM IV, 25Δ risk reversal and butterfly, ATM straddle, expected move, OI walls, smile around the forward. Click B or S to add a leg to the builder. |
| OI & Gamma | OI and change-in-OI by strike, support/resistance, max-pain curve, buildup tally, biggest additions and unwinding (now separated correctly). Dealer gamma exposure (GEX) by strike, total GEX, gamma-flip level and delta-adjusted OI. Intraday OI/PCR trends. |
| Volatility | Term structure of ATM IV with straddles, forward vols between expiries, a moneyness-bucketed surface, the smile, 25Δ RR and fly, constant-maturity 30-day IV, IV rank and percentile, realised vol (10/20/60 day) and the implied-minus-realised premium with a one-year chart. |
| Futures | Near/next/far ladder with basis, annualised carry, forward-implied carry, OI change, buildup, rollover and calendar spreads. Universe buildup breadth, price% vs OI% scatter and a sector roll-up. |
| Market Pulse | Indices and India VIX, NIFTY/BANKNIFTY snapshot, buildup breadth, movers, FII/DII flows, ban list and sectors. |

The header has a symbol palette (⌘K / Ctrl+K or `/`), an IST session clock (pre-open, open, closed; exchange holidays are not modelled), expiry selector with days to expiry, the chain's forward and a data-source badge.

## Data

`src/server/nse/` calls the JSON endpoints behind nseindia.com (`option-chain-contract-info`, `option-chain-v3`, `quote-derivative`, `allIndices`, `equity-stockIndices`, `fiidiiTradeReact`, ban-list and lot-size CSVs) with a browser-like session, throttling, retries and an in-memory cache (bounded to 1,000 entries). If NSE fails, a circuit breaker serves cache or sample data, so pages never hang.

API routes validate `symbol` and `expiry`, answer 400 on bad input and 502 on upstream failure without leaking internals. New routes: `/api/term` (term structure) and `/api/history` (IV and realised-vol history).

**History store.** While live data flows, the server records one 30-day IV reading per IST session and intraday points every 2 minutes to JSON files in `FNO_DATA_DIR` (default `.data/`), written atomically. IV rank and percentile become meaningful after a few weeks of sessions; in sample mode a synthetic one-year history is generated. If the directory is not writable, history is kept in memory.

| Variable | Default | Meaning |
| --- | --- | --- |
| `DATA_PROVIDER` | `nse` | `nse` pulls from nseindia.com with cache/sample fallback; `sample` never calls NSE. |
| `FNO_DATA_DIR` | `.data` | Where the IV history files are written. Mount a volume here in production. |
| `NEXT_OUTPUT` | unset | Set to `standalone` to build the self-contained server used by the Dockerfile. |

Known constraints:

- NSE often blocks cloud and datacentre IPs. For live data, run the app on a machine or VPS in India.
- NSE changes these endpoints without notice; expect occasional fixes in `adapters.ts`.
- To use a broker feed (Dhan, Upstox, Fyers, Kite), add an adapter next to `adapters.ts` and switch on `DATA_PROVIDER` in `src/server/data.ts`.

## Models

All in `src/lib/`, pure TypeScript:

- **Pricing** (`pricing/`): generalised Black-Scholes-Merton with cost of carry *b* (b = 0 is Black-76). Greeks: delta, gamma, theta per day, vega and rho per point, plus vanna, volga, charm and speed. Implied vol by safeguarded Newton with a bisection bracket; quotes below intrinsic are rejected rather than forced.
- **Forward** (`analytics/forward.ts`): each chain gets a forward from same-expiry futures, else the median put-call-parity forward across liquid strikes, else the model. Weekly expiries no longer borrow the monthly future. Carry b = ln(F/S)/T feeds every price and Greek.
- **Smile and surface** (`analytics/vol.ts`, `analytics/term.ts`): smile cleaning, 25Δ risk reversal and butterfly, a smile-implied distribution (Breeden-Litzenberger) for a skew-aware POP, constant-maturity IV by total-variance interpolation, forward vols and close-to-close realised vol.
- **Payoff** (`strategy/payoff.ts`): exact piecewise-linear extremes (including S = 0), breakevens, POP, expected value, P(max profit); later-expiry legs repriced for calendars and diagonals.
- **Margin** (`margin/span.ts`): 16-scenario SPAN-style risk array, short-option minimum, ELM (2% index / 3.5% stock, 3% / 5.25% for deep OTM shorts), +2% ELM on short index options on expiry day, hedge benefit vs. sum of legs. It is an **estimate**: brokers differ by about ±15%.
- **Charges** (`charges.ts`): STT 0.15% of option premium / 0.05% futures (sell side), exchange transaction charges, SEBI fee, stamp duty (buy side), 18% GST and editable brokerage per order.
- **Gamma exposure** (`analytics/gex.ts`): Γ × OI × lot × S² × 1%, calls positive and puts negative (a dealer-short-puts convention), with the flip found by bisection.

Contract defaults (Dec 2026): NIFTY lot 65 (weekly Tuesday expiry), BANKNIFTY 30, FINNIFTY 60, MIDCPNIFTY 120, NIFTYNXT50 25 (monthly, last Tuesday). Lot sizes refresh from NSE's `fo_mktlots.csv` when reachable.

## Testing

```bash
npm run check        # typecheck + lint + unit tests
```

The vitest suite (`tests/`) checks the pricing engine against textbook values (Hull, Haug), every Greek against finite differences, IV round-trips, payoff extremes for standard structures, margin and charge rules, forward inference, smile and GEX analytics, term structure, the history store, share links and CSV formula-injection guards.

## Deploy

```bash
docker build -t fno-terminal .
docker run -p 3000:3000 -v fno-data:/app/.data fno-terminal
```

The app sends a strict Content-Security-Policy and other security headers (`next.config.ts`) and runs as a non-root user in the container.

## Limits

- Analysis only: no orders, no broker login. Margins and charges are estimates.
- POP, EV and expected move use lognormal or smile-implied distributions; real tails can be fatter.
- Exchange holidays are not modelled in the session clock or day counts.
- Intraday OI trends in the browser cover the time the app has been open.

## Roadmap

1. Participant-wise OI (FII/DII/Pro/Client) from NSE Clearing CSVs.
2. BSE SENSEX/BANKEX chains.
3. EOD backtesting from NSE bhavcopy archives.
4. Broker API adapter for tick-accurate data and live positions import.
