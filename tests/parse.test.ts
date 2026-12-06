import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { joinVelocityHistory, parseJupiterMarket, parseVelocityMarkets, JUPITER_MARKETS } from "../lib/parse";
import { loadMarketsFallback } from "../lib/live";

const velocityFixture = {
  markets: [
    {
      symbol: "SOL-PERP",
      marketType: "perp",
      status: "active",
      baseAsset: "SOL",
      oraclePrice: "56.931753",
      markPrice: "56.921500",
      quoteVolume: "18744.913237",
      openInterest: { long: "591.26", short: "-618.83" },
      fundingRate: { long: "-0.00125", short: "0.00125" },
      fundingRate24h: "-0.001198",
      fees: { taker: 0.0002, maker: -0.000025 },
      limits: { leverage: { min: 1, max: 20 } },
    },
    { symbol: "USDT", marketType: "spot", status: "active" },
  ],
};

describe("venue parsers", () => {
  it("normalizes a Velocity perp and ignores spot rows", () => {
    const markets = parseVelocityMarkets(velocityFixture);
    expect(markets).toHaveLength(1);
    const sol = markets[0]!;
    expect(sol.hourlyLongPays).toBeCloseTo(0.0000125, 10);
    expect(sol.basisBps).toBeCloseTo(((56.9215 - 56.931753) / 56.931753) * 10_000, 4);
    expect(sol.oiShortUsd).toBeCloseTo(618.83 * 56.9215, 2);
    expect(sol.maxLeverage).toBe(20);
    expect(sol.maintenanceMarginRatio).toBeCloseTo(0.025, 8);
    expect(sol.takerFee).toBeCloseTo(0.0002, 8);
  });

  it("reads Jupiter custody open interest as 6-decimal USD", () => {
    const market = parseJupiterMarket({
      spec: JUPITER_MARKETS[0]!,
      stats: { price: "56.94612883", volume: "166688510.95" },
      pool: {
        longBorrowRatePercent: "0.0014",
        shortBorrowRatePercent: "0.0005",
        openFeePercent: "0.06",
        maxPriceImpactFeePercent: "0.94",
        longAvailableLiquidity: "10000000.00",
        shortAvailableLiquidity: "10000000.00",
      },
      custody: { mint: JUPITER_MARKETS[0]!.mint, guaranteedUsd: "13018014217225", globalShortSizes: "2515325145498" },
      spotReference: 56.97482078983641,
    });
    expect(market).not.toBeNull();
    expect(market!.oiLongUsd).toBeCloseTo(13_018_014.217225, 3);
    expect(market!.oiShortUsd).toBeCloseTo(2_515_325.145498, 3);
    expect(market!.takerFee).toBeCloseTo(0.0006, 8);
    expect(market!.longBorrowHourly).toBeCloseTo(0.000014, 12);
    expect(market!.maxLeverage).toBe(10);
    expect(market!.referenceLabel).toBe("Jupiter spot reference");
  });

  it("joins hourly candles to funding quote ÷ oracle twap", () => {
    const bars = joinVelocityHistory(
      { records: [{ ts: 1796515200, fillClose: 56.8914, oracleClose: 56.894496 }] },
      {
        records: [
          { ts: 1796515201, fundingRate: "0.000704958", oraclePriceTwap: "56.393137" },
        ],
      },
    );
    expect(bars).toHaveLength(1);
    expect(bars[0]!.fundingLongPays).toBeCloseTo(0.000704958 / 56.393137, 10);
    expect(bars[0]!.close).toBeCloseTo(56.8914, 6);
  });

  it("parses the committed public snapshot", async () => {
    const snapshotPath = path.join(process.cwd(), "data", "fallback", "velocity-markets.json");
    const raw = JSON.parse(await readFile(snapshotPath, "utf8")) as unknown;
    const velocity = parseVelocityMarkets(raw);
    expect(velocity.some((market) => market.symbol === "SOL-PERP" && market.mark > 0)).toBe(true);
    const payload = await loadMarketsFallback();
    expect(payload.fromFallback).toBe(true);
    expect(payload.markets.filter((market) => market.venue === "jupiter-perps").length).toBe(3);
    const history = JSON.parse(
      await readFile(path.join(process.cwd(), "data", "fallback", "history-SOL-PERP.json"), "utf8"),
    ) as { bars: { fundingLongPays: number; close: number }[] };
    expect(history.bars.length).toBeGreaterThan(400);
    const peak = Math.max(...history.bars.map((bar) => Math.abs(bar.fundingLongPays)));
    expect(peak).toBeGreaterThan(0);
    expect(peak).toBeLessThan(0.001);
    expect(history.bars.every((bar) => bar.close > 0)).toBe(true);
  });
});
