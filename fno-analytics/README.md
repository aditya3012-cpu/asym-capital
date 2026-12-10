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
| Strategy Builder | Multi-leg options and futures, 30+ templates grouped by view, calendar and diagonal legs, per-leg enable/duplicate/reprice-to-market. Payoff at expiry and on a target date with breakevens and ±1σ/2σ bands; scenario heatmap (spot × days); Greeks including vanna, volga and charm. Metrics: max profit/loss, lognormal and smile-implied POP, P(max profit), expected value, reward:risk, SPAN-style margin with hedge benefit and expiry-day ELM, return on margin, full charges (STT, exchange, SEBI, stamp, GST, brokerage). Risk warnings flag unlimited loss, illiquid or expired legs, ban-list names and sample data. The optimizer ranks templates by view, objective, defined-risk filter and max-loss budget. **Adjustment ideas** suggest repairs for the position as it stands: add a wing to cap open risk, hedge delta with the near future, roll an in-the-money short to about 25 delta, or take profit / stop out a credit trade; each shows max loss, POP, delta and margin before and after, applies in one click and can be undone. Strategies save locally and share as a link, CSV or JSON. |
| Option Chain | CE/PE LTP, change, IV (solved from mid against the chain's forward), OI, OI change, volume, Greeks, bid/ask, buildup dots. PCR, max pain, ATM IV, 25Δ risk reversal and butterfly, ATM straddle, expected move, OI walls, smile around the forward. Full mode adds intrinsic and time value per side (negative time value is flagged). A marker row shows where spot sits between strikes. Click B or S to add a leg to the builder. |
| OI & Gamma | OI and change-in-OI by strike, support/resistance, max-pain curve, buildup tally, biggest additions and unwinding (now separated correctly). Dealer gamma exposure (GEX) by strike, total GEX, gamma-flip level and delta-adjusted OI. **Positioning by expiry**: PCR, max pain, call/put walls, OI change and share of OI for every listed expiry (click a row to switch). **Buildup heat map**: strike × expiry grid tinted by put-minus-call OI change, with long/short buildup and covering/unwinding marks. Intraday OI/PCR trends. |
| Volatility | Term structure of ATM IV with straddles, forward vols between expiries, a moneyness-bucketed surface, the smile, 25Δ RR and fly, constant-maturity 30-day IV, IV rank and percentile, realised vol (10/20/60 day) and the implied-minus-realised premium with a one-year chart. |
| Futures | Near/next/far ladder with basis, annualised carry, forward-implied carry, OI change, buildup, rollover and calendar spreads. Universe buildup breadth, price% vs OI% scatter and a sector roll-up. |
| Backtest | Replays any single-expiry template over the recorded daily spot/ATM-IV history: entry at a session close with strikes centred on that close, 7/14/30 days to expiry, strike width, take-profit (share of max profit), stop-loss (multiple of credit) and re-entry spacing. Reports net P&L after charges, win rate, average win/loss, profit factor, max drawdown, best/worst trade, return on margin and an annualised Sharpe, with an equity/drawdown chart and a trade log. Legs are model-priced (Black-Scholes at that day's ATM IV, flat smile), so treat it as a study of how a structure behaves, not of achievable fills. |
| Market Pulse | Indices and India VIX, NIFTY/BANKNIFTY snapshot, buildup breadth, movers, FII/DII flows, ban list and sectors. **Participant-wise OI** (Client, DII, FII, Pro) from NSE Clearing's daily file: index-futures net and FII long share, stock-futures net, index call/put net and day-on-day changes. **Expiry calendar** for the next index expiries, with monthly expiries marked; click one to open that symbol and expiry. |

The header has a symbol palette (⌘K / Ctrl+K or `/`), an **alerts** menu (spot, ATM IV, PCR or builder P&L crossing a level; checked on each data refresh while the app is open, shown as a toast and, if allowed, a browser notification; stored locally), an IST session clock (pre-open, open, closed; exchange holidays are not modelled), expiry selector with days to expiry, the chain's forward and a data-source badge.

## Data

`src/server/nse/` calls the JSON endpoints behind nseindia.com (`option-chain-contract-info`, `option-chain-v3`, `quote-derivative`, `allIndices`, `equity-stockIndices`, `fiidiiTradeReact`, ban-list and lot-size CSVs) with a browser-like session, throttling, retries and an in-memory cache (bounded to 1,000 entries). If NSE fails, a circuit breaker serves cache or sample data, so pages never hang.

API routes validate `symbol` and `expiry`, answer 400 on bad input and 502 on upstream failure without leaking internals. Analytics routes: `/api/term` (term structure), `/api/history` (IV and realised-vol history), `/api/oi-expiries` (per-expiry positioning and the strike × expiry buildup matrix), `/api/participants` (participant-wise OI, latest two sessions from `nsearchives.nseindia.com/content/nsccl/fao_participant_oi_DDMMYYYY.csv`) and `/api/calendar` (upcoming index expiries).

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

The vitest suite (`tests/`) checks the pricing engine against textbook values (Hull, Haug), every Greek against finite differences, IV round-trips, payoff extremes for standard structures, margin and charge rules, forward inference, smile and GEX analytics, term structure, the history store, share links and CSV formula-injection guards, per-expiry OI summaries and the buildup matrix, the participant-OI parser and IST session dates, the expiry calendar, adjustment rules (wing, hedge, roll, exits), alert evaluation and storage sanitising, and the backtester (constant-spot straddle keeps the credit less charges, no overlapping trades, settlement on or after expiry, take-profit and stop exits).

## Mac app

`desktop/` packages the terminal as a double-click macOS app (universal: Apple-chip and Intel, macOS 12+). The app runs its own copy of the server on the Mac and fetches NSE data over that Mac's connection. On a Mac, double-click `desktop/Build Mac App.command` (or run `npm run dist:mac` in `desktop/`) to get a `.dmg` to share. [desktop/README.md](desktop/README.md) covers signing and notarization, and [desktop/INSTALL-MAC.md](desktop/INSTALL-MAC.md) is the guide for the people you send it to.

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
- Alerts run in the browser; nothing is checked while the app is closed.
- The backtester uses one ATM IV per day (no skew, no bid-ask) and checks targets and stops only at session closes; calendars and diagonals are not backtested.

## Roadmap

1. BSE SENSEX/BANKEX chains.
2. Backtests priced from NSE F&O bhavcopy archives (real settlement prices and the full smile) instead of the model.
3. Broker API adapter for tick-accurate data, live positions import and server-side alerts.
