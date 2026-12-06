import { describe, expect, it } from "vitest";
import {
  THRESHOLDS,
  annualizeFundingPct,
  aprResolutionPct,
  fundingCost,
  fundingPctPer8h,
  fundingPctPerHour,
  fundingSpread,
  gapPct,
  gapSec,
  median,
  premiumFromCoinGeckoBasis,
  premiumPct,
  printedDecimals,
  rowFlags,
  spreadFlag,
  weightedMean,
} from "../lib/funding";
import {
  ASSETS,
  SOL_MINT,
  USDC_MINT,
  VENUES,
  buildDexReference,
  buildRow,
  parseExchangeTickers,
  parseLatestCandle,
  parsePreciseFunding,
  parseSimplePrice,
  pickPerp,
  pickSolUsdcPools,
  summarizeAsset,
  applyVenueGaps,
} from "../lib/fundingBuild";

const SOL = ASSETS.find((a) => a.asset === "SOL")!;
const venue = (id: string) => VENUES.find((v) => v.id === id)!;

describe("funding annualization", () => {
  it("annualizes an 8h rate: 0.01% per 8h is 10.95% a year", () => {
    expect(annualizeFundingPct(0.01, 8)).toBeCloseTo(10.95, 10);
  });
  it("annualizes an hourly rate: 0.00125% per hour is 10.95% a year", () => {
    expect(annualizeFundingPct(0.00125, 1)).toBeCloseTo(10.95, 10);
  });
  it("keeps the sign (negative = shorts pay)", () => {
    expect(annualizeFundingPct(-0.002, 1)).toBeCloseTo(-17.52, 10);
  });
  it("handles 4h intervals", () => {
    expect(annualizeFundingPct(0.01, 4)).toBeCloseTo(21.9, 10);
  });
  it("rejects a non-positive interval", () => {
    expect(() => annualizeFundingPct(0.01, 0)).toThrow();
  });
  it("converts per-interval to per-hour and per-8h", () => {
    expect(fundingPctPerHour(0.008, 8)).toBeCloseTo(0.001, 12);
    expect(fundingPctPer8h(0.001, 1)).toBeCloseTo(0.008, 12);
    expect(fundingPctPer8h(0.01, 8)).toBeCloseTo(0.01, 12);
  });
  it("prices a rounding step: 0.001% hourly is 8.76%/yr, 0.001% per 8h is 1.095%/yr", () => {
    expect(aprResolutionPct(0.001, 1)).toBeCloseTo(8.76, 10);
    expect(aprResolutionPct(0.001, 8)).toBeCloseTo(1.095, 10);
  });
  it("computes funding cost on a notional: $10,000 at 0.01%/8h for 24h costs a long $3", () => {
    expect(fundingCost(10_000, 0.01, 8, 24)).toBeCloseTo(3, 10);
    expect(fundingCost(10_000, -0.002, 1, 10)).toBeCloseTo(-2, 10);
  });
});

describe("basis math", () => {
  it("premium is positive when the perp is rich", () => {
    expect(premiumPct(101, 100)).toBeCloseTo(1, 12);
    expect(premiumPct(99, 100)).toBeCloseTo(-1, 12);
  });
  it("matches CoinGecko's index_basis_percentage after flipping the sign (real Binance BTCUSDT print)", () => {
    // last 46579.0, index 46589.195, CoinGecko index_basis_percentage 0.022
    const ours = premiumPct(46579.0, 46589.195)!;
    expect(ours).toBeCloseTo(-0.02188, 4);
    expect(premiumFromCoinGeckoBasis(0.022)).toBe(-0.022);
    expect(Math.abs(ours - premiumFromCoinGeckoBasis(0.022)!)).toBeLessThan(0.0005);
  });
  it("matches a positive-premium print too (real Phoenix SOL print)", () => {
    // last 61.88, index 61.84, CoinGecko -0.065 -> premium +0.065
    expect(premiumPct(61.88, 61.84)!).toBeCloseTo(0.0647, 3);
    expect(premiumFromCoinGeckoBasis(-0.065)).toBe(0.065);
  });
  it("returns null on bad inputs", () => {
    expect(premiumPct(1, 0)).toBeNull();
    expect(premiumPct(Number.NaN, 1)).toBeNull();
    expect(gapPct(null, 1)).toBeNull();
    expect(gapPct(1, -1)).toBeNull();
    expect(premiumFromCoinGeckoBasis(null)).toBeNull();
  });
  it("gapPct and gapSec", () => {
    expect(gapPct(61.5, 61.2)!).toBeCloseTo(0.4902, 4);
    expect(gapSec(100, 460)).toBe(360);
    expect(gapSec(null, 1)).toBeNull();
  });
});

describe("helpers", () => {
  it("median and weighted mean", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNull();
    expect(weightedMean([{ value: 10, weight: 3 }, { value: 20, weight: 1 }, { value: 99, weight: null }])).toBeCloseTo(12.5, 12);
    expect(weightedMean([{ value: 10, weight: 0 }])).toBeNull();
  });
  it("printedDecimals", () => {
    expect(printedDecimals(0.001)).toBe(3);
    expect(printedDecimals(0.007873)).toBe(6);
    expect(printedDecimals(1e-7)).toBe(7);
    expect(printedDecimals(0)).toBe(0);
  });
});

describe("flags", () => {
  const base = { premiumPct: 0, fundingAprPct: 0, spotBasisPct: 0, spotGapSec: 0, dexBasisPct: null, dexGapSec: null, ageSec: 10 };
  it("no flags inside thresholds", () => {
    expect(rowFlags(base)).toEqual([]);
  });
  it("premium watch and alert at the documented thresholds", () => {
    expect(rowFlags({ ...base, premiumPct: THRESHOLDS.premiumWatchPct })[0]).toMatchObject({ code: "premium", level: "watch" });
    expect(rowFlags({ ...base, premiumPct: -THRESHOLDS.premiumAlertPct })[0]).toMatchObject({ code: "premium", level: "alert" });
    expect(rowFlags({ ...base, premiumPct: 0.0999 })).toEqual([]);
  });
  it("funding flags use the absolute annualized rate and say who pays", () => {
    const f = rowFlags({ ...base, fundingAprPct: -55 })[0];
    expect(f).toMatchObject({ code: "funding", level: "alert" });
    expect(f.message).toContain("shorts pay");
  });
  it("does not flag spot basis when the prints are too far apart in time", () => {
    expect(rowFlags({ ...base, spotBasisPct: 0.9, spotGapSec: THRESHOLDS.maxCompareGapSec + 1 })).toEqual([]);
    expect(rowFlags({ ...base, spotBasisPct: 0.9, spotGapSec: 60 })[0]).toMatchObject({ code: "spot_basis", level: "alert" });
  });
  it("a stale ticker gets only the stale flag", () => {
    const flags = rowFlags({ ...base, premiumPct: 5, ageSec: THRESHOLDS.staleTickerSec + 1 });
    expect(flags).toHaveLength(1);
    expect(flags[0].code).toBe("stale");
  });
  it("cross-venue spread", () => {
    const rows = [
      { fundingAprPct: 8.76, venueLabel: "A" },
      { fundingAprPct: -17.52, venueLabel: "B" },
      { fundingAprPct: null, venueLabel: "C" },
    ];
    const s = fundingSpread(rows)!;
    expect(s.spreadPp).toBeCloseTo(26.28, 10);
    expect(s.high.venueLabel).toBe("A");
    expect(s.low.venueLabel).toBe("B");
    expect(spreadFlag(s.spreadPp)).toBe("watch");
    expect(spreadFlag(31)).toBe("alert");
    expect(fundingSpread([{ fundingAprPct: 1 }])).toBeNull();
  });
});

const exchangeBody = {
  name: "Binance (Futures)",
  open_interest_btc: 506397.69,
  tickers: [
    {
      symbol: "SOLUSDT",
      base: "SOL",
      target: "USDT",
      coin_id: "solana",
      contract_type: "perpetual",
      last: 61.82,
      index: 61.85618786,
      index_basis_percentage: 0.059,
      funding_rate: 0.008,
      open_interest_usd: 642371889.51,
      converted_last: { usd: "61.77629642788403" },
      last_traded: 1796593855,
      expired_at: null,
    },
    {
      symbol: "SOLUSDC",
      base: "SOL",
      target: "USDC",
      coin_id: "solana",
      contract_type: "perpetual",
      last: 61.76,
      index: 61.80446651,
      index_basis_percentage: 0.072,
      funding_rate: -0.007,
      open_interest_usd: 108675861,
      converted_last: { usd: "61.71633884480941" },
      last_traded: 1796593855,
      expired_at: null,
    },
    {
      symbol: "SOLUSDT_261225",
      base: "SOL",
      target: "USDT",
      coin_id: "solana",
      contract_type: "futures",
      last: 62,
      index: 61.85,
      index_basis_percentage: -0.2,
      funding_rate: 0,
      open_interest_usd: 999999999999,
      converted_last: { usd: "62" },
      last_traded: 1796593855,
      expired_at: 1798185600,
    },
  ],
};

describe("parsing and row building", () => {
  it("parses tickers and picks the highest-OI perpetual, never a dated future", () => {
    const parsed = parseExchangeTickers(exchangeBody)!;
    expect(parsed.tickers).toHaveLength(3);
    expect(pickPerp(parsed.tickers, SOL)!.symbol).toBe("SOLUSDT");
    expect(parseExchangeTickers({ error: "market not found" })).toBeNull();
  });

  it("builds a row with the right units", () => {
    const ticker = pickPerp(parseExchangeTickers(exchangeBody)!.tickers, SOL)!;
    const nowSec = 1796593855 + 120;
    const row = buildRow(venue("binance_futures"), SOL, ticker, {
      nowSec,
      spot: { usd: 61.7, updatedAt: 1796593855 + 30 },
      dex: { network: "solana", pair: "SOL/USDC", priceUsdc: 61.5, usdcUsd: null, priceUsd: 61.5, asOf: 1796593855 + 600, pools: [] },
    });
    expect(row.fundingRatePct).toBe(0.008);
    expect(row.fundingPrecision).toBe("rounded");
    expect(row.fundingAprPct).toBeCloseTo(8.76, 10); // 0.008% x 3 x 365
    expect(row.fundingPctPerHour).toBeCloseTo(0.001, 12);
    expect(row.aprStepPct).toBeCloseTo(1.095, 10);
    expect(row.premiumPct).toBeCloseTo(((61.82 - 61.85618786) / 61.85618786) * 100, 10);
    expect(row.cgPremiumPct).toBe(-0.059);
    expect(row.ageSec).toBe(120);
    expect(row.stale).toBe(false);
    expect(row.spotBasisPct).toBeCloseTo(((61.77629642788403 - 61.7) / 61.7) * 100, 10);
    expect(row.spotGapSec).toBe(30);
    expect(row.dexGapSec).toBe(600);
    // DEX gap is 10 minutes, so even a 0.45% gap is not flagged.
    expect(row.flags.find((f) => f.code === "dex_basis")).toBeUndefined();
  });

  it("uses the unrounded /derivatives rate only when the trade time matches", () => {
    const ticker = pickPerp(parseExchangeTickers(exchangeBody)!.tickers, SOL)!;
    const precise = parsePreciseFunding([
      { exchange_id: "binance_futures", symbol: "SOLUSDT", contract_type: "perpetual", funding_rate: 0.007873, last_traded_at: 1796593855 },
    ]);
    const row = buildRow(venue("binance_futures"), SOL, ticker, { nowSec: 1796593900, spot: null, dex: null, precise });
    expect(row.fundingRatePct).toBe(0.007873);
    expect(row.fundingPrecision).toBe("full");
    expect(row.fundingAprPct).toBeCloseTo(0.007873 * 3 * 365, 10);

    const old = parsePreciseFunding([
      { exchange_id: "binance_futures", symbol: "SOLUSDT", contract_type: "perpetual", funding_rate: 0.5, last_traded_at: 1 },
    ]);
    const row2 = buildRow(venue("binance_futures"), SOL, ticker, { nowSec: 1796593900, spot: null, dex: null, precise: old });
    expect(row2.fundingRatePct).toBe(0.008);
  });

  it("hourly venues annualize 24x a day", () => {
    const ticker = { ...pickPerp(parseExchangeTickers(exchangeBody)!.tickers, SOL)!, fundingRatePct: 0.001 };
    const row = buildRow(venue("pacifica"), SOL, ticker, { nowSec: 1796593900, spot: null, dex: null });
    expect(row.fundingAprPct).toBeCloseTo(8.76, 10);
    expect(row.solana).toBe("native");
  });

  it("summarizes an asset: OI-weighted APR, spread, Solana OI share", () => {
    const t = pickPerp(parseExchangeTickers(exchangeBody)!.tickers, SOL)!;
    const ctx = { nowSec: 1796593900, spot: null, dex: null };
    const a = buildRow(venue("binance_futures"), SOL, { ...t, openInterestUsd: 300, fundingRatePct: 0.01 }, ctx); // 10.95%
    const b = buildRow(venue("pacifica"), SOL, { ...t, openInterestUsd: 100, fundingRatePct: -0.002 }, ctx); // -17.52%
    const s = summarizeAsset(SOL, [a, b], null, null);
    expect(s.oiWeightedAprPct).toBeCloseTo((10.95 * 300 - 17.52 * 100) / 400, 10);
    expect(s.fundingSpreadPp).toBeCloseTo(28.47, 10);
    expect(s.totalOiUsd).toBe(400);
    expect(s.solanaVenueOiUsd).toBe(100);
    expect(s.flags[0]).toMatchObject({ code: "funding_spread", level: "watch" });
  });
});

describe("spot and Solana onchain parsing", () => {
  it("parses /simple/price", () => {
    const spot = parseSimplePrice({ solana: { usd: 61.54249728897255, last_updated_at: 1796594486 }, bad: { usd: 0 } });
    expect(spot.solana).toEqual({ usd: 61.54249728897255, updatedAt: 1796594486 });
    expect(spot.bad).toBeUndefined();
  });

  it("keeps only real SOL/USDC pools by mint, drops look-alikes and thin pools", () => {
    const pool = (address: string, base: string, quote: string, reserve: string, dex = "orca") => ({
      attributes: { address, name: "SOL / USDC", reserve_in_usd: reserve },
      relationships: { base_token: { data: { id: `solana_${base}` } }, quote_token: { data: { id: `solana_${quote}` } }, dex: { data: { id: dex } } },
    });
    const pools = pickSolUsdcPools({
      data: [
        pool("thin", SOL_MINT, USDC_MINT, "5000"),
        pool("fake", "FakeSo1111", USDC_MINT, "1797695408"),
        pool("deep", SOL_MINT, USDC_MINT, "14244103.42", "orca"),
        pool("mid", SOL_MINT, USDC_MINT, "4802270.64", "raydium-clmm"),
        pool("monero", "ACoY7s", SOL_MINT, "1797695408"),
      ],
    });
    expect(pools.map((p) => p.address)).toEqual(["deep", "mid"]);
  });

  it("reads the newest candle and builds a median reference", () => {
    const candle = parseLatestCandle({
      data: { attributes: { ohlcv_list: [[1796594400, 61.5, 61.5, 61.2, 61.2, 1], [1796594460, 61.2, 61.23, 61.15, 61.229, 1]] } },
    });
    expect(candle).toEqual({ ts: 1796594460, close: 61.229 });
    const ref = buildDexReference([
      { address: "a", dex: "orca", name: "", reserveUsd: 3, closeUsdc: 61.2, candleTs: 1796594460 },
      { address: "b", dex: "ray", name: "", reserveUsd: 2, closeUsdc: 61.3, candleTs: 1796594400 },
      { address: "c", dex: "bad", name: "", reserveUsd: 1, closeUsdc: 70, candleTs: 1796594460 },
    ], 1.001)!;
    expect(ref.pools.find((p) => p.address === "c")!.usedInMedian).toBe(false);
    expect(ref.priceUsdc).toBeCloseTo(61.25, 10);
    expect(ref.usdcUsd).toBe(1.001);
    expect(ref.priceUsd).toBeCloseTo(61.25 * 1.001, 10);
    expect(ref.asOf).toBe(1796594400);
    const noRate = buildDexReference([{ address: "a", dex: "orca", name: "", reserveUsd: 3, closeUsdc: 61.2, candleTs: 1 }])!;
    expect(noRate.usdcUsd).toBeNull();
    expect(noRate.priceUsd).toBe(61.2);
  });
});

describe("venue gap", () => {
  const t = pickPerp(parseExchangeTickers(exchangeBody)!.tickers, SOL)!;
  const ctx = { nowSec: 1796593900, spot: null, dex: null };
  it("flags a venue far from the cross-venue median when trade times line up", () => {
    const rows = [
      buildRow(venue("binance_futures"), SOL, { ...t, lastUsd: 100 }, ctx),
      buildRow(venue("bybit"), SOL, { ...t, lastUsd: 100.05 }, ctx),
      buildRow(venue("okex_swap"), SOL, { ...t, lastUsd: 99.95 }, ctx),
      buildRow(venue("phoenix"), SOL, { ...t, lastUsd: 100.6 }, ctx),
    ];
    applyVenueGaps(rows);
    // median of 99.95, 100, 100.05, 100.6 = 100.025
    expect(rows[3].venueGapPct).toBeCloseTo(((100.6 - 100.025) / 100.025) * 100, 10);
    expect(rows[3].flags.find((f) => f.code === "venue_gap")).toMatchObject({ level: "alert" });
    expect(rows[0].flags.find((f) => f.code === "venue_gap")).toBeUndefined();
  });
  it("does not flag when the venue's last trade is far from the others in time", () => {
    const rows = [
      buildRow(venue("binance_futures"), SOL, { ...t, lastUsd: 100 }, ctx),
      buildRow(venue("bybit"), SOL, { ...t, lastUsd: 100 }, ctx),
      buildRow(venue("phoenix"), SOL, { ...t, lastUsd: 101, lastTraded: (t.lastTraded as number) - 600 }, ctx),
    ];
    applyVenueGaps(rows);
    expect(rows[2].venueGapPct).toBeCloseTo(1, 10);
    expect(rows[2].flags.find((f) => f.code === "venue_gap")).toBeUndefined();
  });
  it("needs at least three fresh venues", () => {
    const rows = [buildRow(venue("binance_futures"), SOL, { ...t, lastUsd: 100 }, ctx), buildRow(venue("bybit"), SOL, { ...t, lastUsd: 110 }, ctx)];
    applyVenueGaps(rows);
    expect(rows[1].venueGapPct).toBeNull();
  });
});
