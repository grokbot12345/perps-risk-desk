import { describe, expect, it } from "vitest";
import {
  bookEquity,
  closePosition,
  dailyStopActive,
  freshBook,
  markToMarket,
  openPosition,
  previewOrder,
} from "../lib/paper";
import type { DeskMarket } from "../lib/types";

const market: DeskMarket = {
  id: "velocity:SOL-PERP",
  venue: "velocity",
  venueLabel: "Velocity",
  symbol: "SOL-PERP",
  base: "SOL",
  mark: 100,
  referencePrice: 100,
  referenceLabel: "Oracle",
  basisBps: 0,
  fundingMode: "signed",
  hourlyLongPays: 0.00001,
  longBorrowHourly: null,
  shortBorrowHourly: null,
  hourlyLongPays24h: 0.00001,
  oiLongUsd: 1_000_000,
  oiShortUsd: 1_000_000,
  volume24hUsd: 5_000_000,
  takerFee: 0.0002,
  maxLeverage: 20,
  maintenanceMarginRatio: 0.025,
  longLiquidityUsd: 5_000_000,
  shortLiquidityUsd: 5_000_000,
  slippageFloorBps: 8,
  slippageCapBps: 150,
  assumption: "test",
};

describe("paper fills, funding, and rules", () => {
  const now = Date.parse("2026-12-06T00:00:00Z");

  it("fills through the fee and the slippage floor, then accrues a day of funding", () => {
    const opened = openPosition(freshBook(10_000, now), {
      market,
      side: "long",
      baseSize: 2,
      leverage: 5,
      entryPrice: 100,
      markPrice: 100,
      now,
      id: "p1",
    });
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    const position = opened.book.positions[0]!;
    expect(position.entryPrice).toBeCloseTo(100 * 1.0008, 6);
    const notional = 2 * position.entryPrice;
    expect(position.openFee).toBeCloseTo(notional * 0.0002, 6);
    expect(position.margin).toBeCloseTo(notional / 5, 6);
    expect(opened.book.cash).toBeCloseTo(10_000 - position.margin - position.openFee, 6);

    const later = markToMarket(opened.book, [{
      marketId: market.id,
      mark: 100,
      hourlyLongPays: 0.00001,
      longBorrowHourly: null,
      shortBorrowHourly: null,
    }], now + 24 * 3600 * 1000);
    const accrued = later.positions[0]!.fundingPaid;
    expect(accrued).toBeCloseTo(2 * 100 * 0.00001 * 24, 4);
    expect(later.cash).toBeCloseTo(opened.book.cash - accrued, 4);
  });

  it("blocks a size that breaks the risk rule and a book on the daily stop", () => {
    const book = freshBook(1_000, now);
    const preview = previewOrder({
      book,
      market,
      side: "long",
      baseSize: 50,
      leverage: 10,
      entryPrice: 100,
      markPrice: 100,
    });
    expect(preview.blocks.some((line) => line.includes("Risk is"))).toBe(true);
    const stopped = { ...book, cash: 960, dayStartEquity: 1_000 };
    expect(dailyStopActive(stopped)).toBe(true);
    const attempt = openPosition(stopped, {
      market,
      side: "long",
      baseSize: 0.1,
      leverage: 2,
      entryPrice: 100,
      markPrice: 100,
      now,
    });
    expect(attempt.ok).toBe(false);
  });

  it("closes at a worse price than the mark and keeps the loss inside the book", () => {
    const opened = openPosition(freshBook(10_000, now), {
      market,
      side: "long",
      baseSize: 1,
      leverage: 2,
      entryPrice: 100,
      markPrice: 100,
      now,
      id: "p2",
    });
    if (!opened.ok) throw new Error("expected open");
    const closed = closePosition(opened.book, "p2", 100, now + 1000);
    expect(closed.positions).toHaveLength(0);
    expect(bookEquity(closed)).toBeLessThan(10_000);
  });

  it("refuses a fantasy entry that is far from the live mark", () => {
    const preview = previewOrder({
      book: freshBook(10_000, now),
      market,
      side: "long",
      baseSize: 1,
      leverage: 2,
      entryPrice: 80,
      markPrice: 100,
    });
    expect(preview.blocks.some((line) => line.includes("50 bps"))).toBe(true);
  });
});
