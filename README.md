# Perps Risk Desk

Paper-only risk terminal for Solana perpetuals. It shows live funding, basis, and open interest, sizes a position against explicit risk rules, simulates fills with fees, slippage, and funding, and scores a simple strategy on a holdout window. The backtest verdict is **Not proven** unless every pre-registered gate passes.

It does not connect a wallet, sign a transaction, or send an order. It is not financial advice.

Built during the Solana Foundation [Perps and Prediction Markets](https://hackathons.solana.com/hackathons/perps-and-prediction-markets) hackathon (submissions close 8 December 2026, 4:00pm ET). This repository is that submission: a new project, written in the hackathon window.

Live app: [https://perps-risk-desk.vercel.app](https://perps-risk-desk.vercel.app)

Long Tail build (branch `longtail-funding-monitor`): [https://perps-risk-desk-longtail.vercel.app](https://perps-risk-desk-longtail.vercel.app), a separate Vercel project so the Perps hackathon deploy above stays unchanged until that entry closes.

## What's new since Dec 1: Funding & basis monitor (Long Tail, CoinGecko API)

Built on 6 December 2026 for [Long Tail](https://superteam.fun/earn/hackathon/long-tail) (Superteam × CoinGecko, Trading & Financial Markets track). Everything in this section is new code: `lib/funding.ts`, `lib/fundingBuild.ts`, `lib/fundingLive.ts`, `lib/coingecko.ts`, `app/api/funding`, `components/Funding.tsx`, and `tests/funding.test.ts`. The earlier desk (Markets, Risk, Paper book, Backtest) is unchanged apart from the new tab.

The **Funding & basis** tab compares SOL, BTC, and ETH perpetuals across Solana-native venues (Pacifica, Phoenix), a Solana-ecosystem exchange (Backpack), Hyperliquid, and Binance, Bybit, and OKX. For each venue it shows:

- last price and the venue's index, and the **premium to index**, `(last − index) / index`;
- the perp's USD price against the **median of the other venues** in the same CoinGecko snapshot;
- the perp against **CoinGecko aggregated spot** and, for SOL, against a **Solana onchain SOL/USDC** price;
- **funding as reported** (percent per funding interval), the interval and where it comes from, per-8h and **simple annualized** rates, and what one printed rounding step is worth;
- **open interest** in USD, and the time and age of the last trade.

Above the tables, a list of **divergences** crosses explicit thresholds: premium to index (watch 0.10%, alert 0.25%), venue vs median (0.20% / 0.50%), perp vs spot or Solana DEX (0.25% / 0.50%), absolute annualized funding (20% / 50% a year), cross-venue funding spread (15 / 30 percentage points), and Solana DEX vs aggregated spot (0.30% / 0.60%). Two prints more than five minutes apart are shown but never flagged. Neither is a ticker that has not traded for two hours.

It is a monitor, not a signal. The tab says what a funding spread would cost to hold: two accounts, two margins, four fills of fees, and a rate that resets every interval. No profit is claimed and nothing here has been backtested as a strategy.

![Funding & basis monitor](docs/screenshots/longtail-01-funding-overview.png)

![SOL across venues, against CoinGecko spot and the Solana DEX price](docs/screenshots/longtail-02-sol-table.png)

![Solana onchain SOL/USDC reference, venues, and how to read the numbers](docs/screenshots/longtail-03-solana-reference.png)

### How the CoinGecko API is used

All calls are server-side in `app/api/funding` (60 s cache with a key, 180 s without). The key never reaches the browser.

| Endpoint | What we use |
| --- | --- |
| `GET /derivatives/exchanges/{id}?include_tickers=unexpired` | Per venue: `last`, `index`, `index_basis_percentage`, `funding_rate`, `open_interest_usd`, `converted_last.usd`, `last_traded`, `contract_type`. One perpetual per asset per venue, the one with the most open interest. Dated futures are excluded. |
| `GET /derivatives` | Top tickers with unrounded `funding_rate`. Used instead of the 3-decimal rate when the same exchange, symbol, and trade time match. |
| `GET /derivatives/exchanges/list` (checked while building) | Found the Solana venue ids: `pacifica`, `phoenix`, `drift_protocol`, `flash-trade`, `backpack-futures`. Drift and Flash Trade return 404 on the tickers endpoint today; the app lists them as "no data" instead of hiding them. |
| `GET /simple/price?ids=solana,bitcoin,ethereum,usd-coin&include_last_updated_at=true&precision=full` | Aggregated USD spot with its update time, and USDC/USD for converting the DEX price. |
| `GET /onchain/networks/solana/tokens/{SOL mint}/pools` | SOL pools on Solana. Kept only when base is the wSOL mint and quote is the USDC mint (by address, not by name; the response includes look-alike pools with fake reserves) and reserve is over $1M. Deepest three. |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/minute?aggregate=1&limit=2&currency=token` | Each pool's own latest 1-minute close in USDC per SOL, with its timestamp. The median is the Solana DEX reference. |

Units, so the numbers are right:

- `funding_rate` is a **percent per funding interval** (0.01 = 0.01%). Annualized = rate × (24 ÷ interval hours) × 365, simple. Intervals: Pacifica, Phoenix, Backpack, Hyperliquid hourly (each venue's docs); Binance, Bybit, OKX 8 hours (venue default; some contracts settle more often, and the UI marks these as "venue default").
- The per-exchange endpoint prints funding to 0.001%. On an hourly venue that is 8.76% a year per step. The UI shows the step on every row.
- `index_basis_percentage` is `(index − last) / index`, positive when the perp is *below* its index. The app reports the usual premium sign and shows CoinGecko's field, flipped, beside it as a cross-check.
- CoinGecko's derivatives tickers usually trail its spot price by several minutes. The time gap is printed under every spot comparison.

Key handling: `COINGECKO_API_KEY` uses `https://pro-api.coingecko.com/api/v3` with the `x-cg-pro-api-key` header. `COINGECKO_API_PLAN=demo` switches to the demo host and header. With no key the app uses the public CoinGecko API and the public GeckoTerminal API for onchain data, so it builds and runs without credentials. Errors name the path and status only.

Attribution: "Data provided by CoinGecko" and "On-chain data provided by GeckoTerminal", with links, sit directly above the data on the tab.

### How Solana is used

- **Solana perp venues.** Pacifica and Phoenix are tagged *Solana*, and Backpack *Solana eco*. Each asset summary shows how much of the open interest on screen sits on Solana-linked venues. Drift and Flash Trade are listed with their status.
- **Solana onchain spot.** The SOL reference price comes from the deepest SOL/USDC pools on Solana (Orca, Raydium, and others as liquidity moves), read through CoinGecko's onchain endpoints for network `solana`. Every SOL perp is compared to it, and it is compared to CoinGecko's aggregated spot.
- **Direct Solana venue reads.** A cross-check table puts the desk's existing direct reads of Jupiter Perps and Velocity (the Drift v2 fork) next to the CoinGecko numbers. Those rows are labeled as venue APIs, not CoinGecko.
- The rest of the desk already reads Jupiter Perps and Velocity directly (see below).

## Screenshots

Taken against the live public endpoints.

![Markets](docs/screenshots/01-markets-desktop.png)

![Risk rule blocking an oversized trade](docs/screenshots/02-risk-blocked.png)

![Sized inside the 1% rule](docs/screenshots/03-risk-sized.png)

![Paper book](docs/screenshots/04-paper-book.png)

![Backtest verdict](docs/screenshots/05-backtest.png)

![Markets on a phone](docs/screenshots/06-markets-mobile.png)

## What it does

1. **Markets.** Live public prints for Jupiter Perps (SOL, ETH, BTC) and Velocity, the Drift v2 fork (SOL, BTC, ETH, and the other active perps the stats endpoint returns).
2. **Risk.** For a size, leverage, and entry: liquidation price, distance to liquidation, funding per day, and the fraction of paper equity the trade posts. The paper button stays off when the trade breaks the risk-per-trade rule, the daily loss stop, or the drawdown halt.
3. **Paper book.** Simulated opens and closes. Fills pay the published taker or open fee and a slippage estimate. Funding accrues from the live rate. Equity curve and drawdown update in the browser. State stays in `localStorage`.
4. **Honest backtest.** A funding-and-trend rule on Velocity's public hourly archive. Parameters are chosen only on the period before the last 14 days. Sharpe, t-stat, max drawdown, and trade count are reported on the holdout, after costs. The headline defaults to **Not proven**.

## How it uses Solana perps data

Every figure on the markets panel comes from a public HTTP endpoint that was answered successfully while this was built (6 December 2026), or it is labeled as a desk assumption.

| What | Endpoint | What we use |
| --- | --- | --- |
| Velocity markets | `GET https://data.velocity.exchange/stats/markets` | Mark, oracle, basis, signed funding, open interest, 24h quote volume, taker fee, max leverage |
| Velocity candles | `GET https://data.velocity.exchange/market/{symbol}/candles/60?limit=1000` | Hourly fill close and oracle close |
| Velocity funding history | `GET https://data.velocity.exchange/market/{symbol}/fundingRates?limit=750` | Hourly `fundingRate` (quote per base) ÷ `oraclePriceTwap` |
| Jupiter perp price and volume | `GET https://perps-api.jup.ag/v1/market-stats?mint=` | Mark (the only price that endpoint publishes) and 24h volume |
| Jupiter borrow, fee, liquidity | `GET https://perps-api.jup.ag/v1/pool-info?mint=` | Long and short borrow rates, open fee, available liquidity, max price impact |
| Jupiter open interest | `GET https://perps-api.jup.ag/v1/jlp-info` | Custody `guaranteedUsd` (long) and `globalShortSizes` (short), both 6-decimal USD |
| Jupiter spot reference | `GET https://lite-api.jup.ag/price/v3?ids=` | Reference for Jupiter basis. This is not an oracle print. |

Checked and **not** used:

- `data.api.drift.trade` does not resolve. Drift's own migration notes point historical reads at Velocity.
- The original Drift program `dRiftyHA39MWEi3m9aunc5MzRF1JYuBsbn6VPcn33UH` is still on mainnet and is paused. This desk does not present it as a live book.
- Pyth Hermes (`hermes.pyth.network`) returned 401 without an API key, so it is not a source.
- Velocity `POST /tx/*` routes build transactions. This app never calls them.

A Velocity fill signature from the public trades feed (`FillPerpOrder` on program `vELoC1audYbSYVRXn1vPaV8Axoa9oU6BYmNGZZBDZ1P`) was confirmed on Solana mainnet via `getTransaction`.

### Units that are easy to get wrong

- Velocity's live `fundingRate.long` is the cashflow **to longs**, in percent per hour. `-0.00125` means longs pay 0.00125% per hour. The desk stores the fraction longs pay, `0.0000125`, about 10.95% APR.
- Velocity history is a different unit: quote paid per 1 base. Dividing by the oracle TWAP matches the live percent. The parser test locks that pair of prints together.
- Jupiter `longBorrowRatePercent: "0.0014"` is treated as 0.0014% per hour (about 12.3% APR). Both sides pay the pool. It is not a zero-sum funding rate, and the UI says so.

### Desk assumptions (not on-chain parameters)

- Velocity stats include max leverage but not maintenance margin. Maintenance is assumed to be half of initial margin at that max leverage (2.5% when max leverage is 20x).
- Jupiter's public perps API does not publish maintenance or max leverage. This desk caps Jupiter at 10x and assumes 5% maintenance. A higher cap would be born liquidated under that assumption, so the desk refuses to invent a 50x or 100x number.
- Jupiter close fee is assumed equal to the published open fee.
- Velocity slippage uses 24h quote volume as a liquidity proxy, with an 8 bp floor and a 150 bp cap. Jupiter slippage uses the side's available liquidity, a 2 bp floor, and the published max price-impact percent as the cap.
- Liquidation (isolated):

  Long: `(entry × size − margin after open fee) / (size × (1 − maintenance))`

  Short: `(entry × size + margin after open fee) / (size × (1 + maintenance))`

These are a risk desk's formulas. They are not a claim that a program will liquidate on that exact tick.

## Architecture

```
app/                Next.js App Router UI
app/api/markets     Server proxy, 20s memory cache, snapshot fallback
app/api/history     Velocity candles joined to funding, 5 min cache, snapshot fallback
app/api/funding     CoinGecko derivatives, spot, and Solana onchain data, 60 s cache (new)
lib/coingecko.ts    Server-only CoinGecko client: pro, demo, or public host (new)
lib/funding.ts      Funding annualization, premium, divergence flags (new)
lib/fundingBuild.ts Parsers and payload builder for the monitor (new)
lib/risk.ts         Liquidation, funding, sizing, slippage, Sharpe, t-stat
lib/paper.ts        Paper book: fills, accrual, stops, drawdown halt
lib/backtest.ts     Walk-forward funding/trend backtest and gates
lib/parse.ts        Normalizers for the public payloads
data/fallback       Real responses captured by scripts/refresh-fallback.ts
```

The browser never holds a key. It calls this app's own routes. If a venue errors, the route returns the other venue and lists the error. If both fail, it serves the committed snapshot and marks the pill **snapshot**.

The backtest runs in the browser on bars the server fetched, using the same `runBacktest` function the unit tests call.

### Strategy and gates

Each hour the book is long one unit of notional, short one unit, or flat.

- Short only when the funding APR longs pay is above a threshold **and** the lookback return is not positive.
- Long only when the funding APR is below the negative threshold **and** the lookback return is not negative.

The threshold (0, 10, 25, 50, 100% APR) and lookback (24, 48, 96 hours) are chosen by the best train Sharpe among settings with at least six train entries. The last 14 days are not in that search.

The position chosen on a bar earns that bar's price change and that bar's funding. Fees and slippage are charged when the position changes. Notional is 1x. Leverage is not applied in the backtest, because leverage would inflate the Sharpe without a new idea.

Gates, all required before the headline can leave **Not proven**:

1. At least 21 days of joined public history.
2. A last-14-day test window the search does not see.
3. At least 8 position changes in the test window.
4. Positive test net return after costs.
5. Test Sharpe (hourly returns, annualized by √(24×365)) at least 1.
6. Test t-stat at least 2.
7. Test max drawdown at most 20%.
8. Train return positive and the same sign as the test.

A pass is labeled **Gates passed on this sample**, with the sentence that one window is not a process. A short archive is **Not enough public history**, not a quiet pass.

Public funding history on the Velocity route used here is about 31 days. That is long enough to run the gates and too short to prove a strategy. The UI says that.

## How to run

```bash
npm install
npm test
npm run dev
```

Open `http://localhost:3000`. No environment variables are required.

For the Funding & basis tab with your own CoinGecko key:

```bash
cp .env.example .env.local
# edit .env.local: COINGECKO_API_KEY=<your key>   (COINGECKO_API_PLAN=pro or demo)
```

Without a key the tab uses the public APIs, which rate-limit sooner. `.env.local` is git-ignored.

```bash
npm run build && npm start
npm run refresh-fallback   # re-fetch public snapshots into data/fallback
```

## Deploy

The app is a standard Next.js project. No secrets, no database.

**Vercel**

1. Push the repository to GitHub (the hackathon form accepts a GitHub link).
2. Import the repo at [vercel.com/new](https://vercel.com/new). Framework preset: Next.js.
3. Optional: add `COINGECKO_API_KEY` (and `COINGECKO_API_PLAN` if it is a demo key) as an environment variable. Leave it empty to use the public APIs. Deploy.
4. Put the `https://….vercel.app` URL in the submission as the live demo.

**Origin.** This project was created as a private Origin draft. Publishing it (a name you choose) and connecting that repo to Vercel is the same deploy: the build does not need credentials at runtime. Do not add an RPC key unless you want one; the public endpoints above are enough.

## Tests

`npm test` runs Vitest on:

- Liquidation price, including the maintenance identity and the effect of an open fee.
- Funding sign and size for signed rates and for Jupiter-style borrow.
- Position sizing against a risk budget.
- The Velocity live-vs-history unit conversion and the Jupiter borrow-percent conversion.
- Paper fills (fee + slippage), 24h funding accrual, the risk-rule block, the daily stop, and rejection of an entry far from the mark.
- Backtest verdicts: not proven on a flat zero-funding sample, insufficient data on a short sample, gates passed only on a series built to clear them, and costs reducing return.
- Parsers against fixture payloads and against the committed public snapshot.
- Funding and basis (new): 8h and hourly annualization, per-hour and per-8h conversion, the value of a rounding step, funding cost on a notional, the premium sign against real CoinGecko prints, flag thresholds and the stale and time-gap rules, cross-venue spread and venue median, OI weighting, the unrounded-rate match, the SOL/USDC pool filter (look-alike and thin pools dropped), the DEX median and USDC conversion.

## Limitations

- Funding & basis: funding intervals for Binance, Bybit, and OKX are venue defaults and can differ by contract. CoinGecko's derivatives snapshot lags its spot by minutes, so spot comparisons are often informational only. Hyperliquid's price in CoinGecko's snapshot sat 0.3–0.5% under the other venues several times while this was built; the app flags it as reported and does not correct it.

- Paper fills are a model. They are not the venue's matching engine, and they do not move the real book.
- Funding while the tab is closed accrues at the current rate, for at most seven days, not along the path of rates you missed. The blotter says so when the gap is longer than six hours.
- Velocity's SOL book was thin on the day this was built (24h volume in the tens of thousands of dollars, against Jupiter SOL volume in the hundreds of millions). The slippage cap and the backtest costs exist because of that. A backtest on a thin book is evidence about that book, not about Jupiter.
- Jupiter basis is perp versus the Jupiter price API, not versus Pyth. The column is labeled that way.
- The daily loss stop uses the first equity the desk sees on a UTC day if the tab was closed at midnight.
- No mobile wallet, no notifications, no multi-user accounts. The paper book is local to the browser.

## Three-minute demo script

Read this while recording. Keep the browser on the desk. Do not connect a wallet. There is nothing to connect.

- **0:00** "This is Perps Risk Desk. It is a paper terminal for Solana perps. It does not connect a wallet and it cannot send an order. It is not financial advice. The point is to show funding, liquidation, and a backtest after costs, and to say when that is not an edge."
- **0:25** On Markets: "These rows are live public data. Jupiter Perps shows the pool price, 24-hour volume, open interest from the JLP custodies, and borrow rates. Both longs and shorts pay the pool. That is not classic funding. Velocity is the Drift v2 fork, still a Solana program. Here the perp has a mark and an oracle, so basis is real. Drift's old data host does not resolve, and the original program is paused, so I am not going to pretend it is a live venue."
- **1:05** Click SOL on Jupiter, then a size that is too big. "Liquidation price, distance, funding per day, and the percent of equity at risk. The rule is one percent of equity in margin and fees. The button stays off. Same if the daily loss stop or the drawdown halt is on."
- **1:35** Click "Size to the risk rule", then "Paper this long". "The fill includes the published open fee and slippage. The book is in the browser. Equity, drawdown, and funding update off the public mark. Nothing was signed."
- **2:05** Open Honest backtest, run SOL-PERP. "Parameters were chosen on the earlier window only. The last 14 days are the test. Fees and slippage are in the result. Sharpe, t-stat, max drawdown, trade count. The verdict says not proven unless every gate on this list is a pass. A pass would still be one short sample, not permission to trade it."
- **2:40** "The math is unit-tested. The sources are listed in the README. This is a risk desk, not a signal service."

## Submission notes

- Register at [hackathons.solana.com](https://hackathons.solana.com/hackathons/perps-and-prediction-markets), then Submit Project before **Tuesday 8 December 2026, 4:00pm ET**.
- Include at least one of: this GitHub repo (public), the Vercel demo, or a video. A pitch video is 3 minutes. A technical video can run to 5. The script above is the pitch.
- One submission per team. Invite teammates from the form if you have them.
- Say that the whole project was built during the hackathon. It does not extend an older product.
- Open-source pieces: Next.js, React. Say so if the form asks. There is no separate AI-code ban on this hackathon's published rules. Solana Playground's own blurb on the page mentions an AI assistant. A different event, the Solana Mobile hackathon, did ban AI-written code. That rule is not on this page. If a judge asks, the risk math is covered by tests and the data sources are the ones above.
- This project does **not** enter the pm-AMM bounty. That bounty wants the pm-AMM as the core of a product and scores real on-chain volume. Bolting it on would be the mock the bounty tells you not to submit.
- Main-track judging, from the hackathon page: could this be a real product people use? They look for a real user and problem, a working end-to-end demo, a reason it belongs on Solana, and quality of execution. Suggested submission blurb:

> Perps Risk Desk is a paper terminal for people who already trade Solana perps and do not have a honest pre-trade check. It reads public Jupiter Perps and Velocity (Drift v2 fork) data: funding or borrow, mark versus oracle or spot reference, and open interest. It blocks paper trades that break a risk-per-trade cap, a daily loss stop, or a drawdown halt, and it simulates fees, slippage, and funding. The backtest is walk-forward, costs included, and the verdict stays "not proven" unless pre-registered gates pass. No wallet, no orders, not advice. Built entirely during this hackathon.

## License

MIT. See [LICENSE](LICENSE).
