import { describe, expect, it } from "vitest";
import {
  bornLiquidated,
  distanceToLiquidation,
  fundingPayment,
  hourlyFractionToApr,
  hoursToEarnRoundTrip,
  jupiterBorrowHourlyFraction,
  liquidationPrice,
  maxBaseForRisk,
  slippageBps,
  velocityHistoricalLongPays,
  velocityLongPaysFraction,
} from "../lib/risk";

describe("liquidation price", () => {
  it("matches the isolated maintenance identity for a long", () => {
    const entry = 100;
    const size = 2;
    const leverage = 10;
    const mmr = 0.05;
    const margin = (entry * size) / leverage;
    const price = liquidationPrice({ side: "long", entryPrice: entry, baseSize: size, margin, maintenanceMarginRatio: mmr });
    expect(price).toBeCloseTo(180 / 1.9, 8);
    const equity = margin + size * (price! - entry);
    const maintenance = size * price! * mmr;
    expect(equity).toBeCloseTo(maintenance, 8);
    expect(distanceToLiquidation("long", entry, price)).toBeCloseTo((entry - price!) / entry, 8);
  });

  it("matches the isolated maintenance identity for a short", () => {
    const entry = 100;
    const size = 1;
    const margin = 10;
    const mmr = 0.05;
    const price = liquidationPrice({ side: "short", entryPrice: entry, baseSize: size, margin, maintenanceMarginRatio: mmr });
    expect(price).toBeCloseTo(110 / 1.05, 8);
    const equity = margin + size * (entry - price!);
    expect(equity).toBeCloseTo(size * price! * mmr, 8);
  });

  it("pulls a long liquidation up when the open fee has already left the margin", () => {
    const noFee = liquidationPrice({
      side: "long",
      entryPrice: 100,
      baseSize: 1,
      margin: 10,
      maintenanceMarginRatio: 0.05,
    });
    const withFee = liquidationPrice({
      side: "long",
      entryPrice: 100,
      baseSize: 1,
      margin: 9.88,
      maintenanceMarginRatio: 0.05,
    });
    expect(withFee!).toBeGreaterThan(noFee!);
  });

  it("returns null for a non-positive price or absurd maintenance", () => {
    expect(
      liquidationPrice({ side: "long", entryPrice: 100, baseSize: 1, margin: 200, maintenanceMarginRatio: 0.05 }),
    ).toBeNull();
    expect(
      liquidationPrice({ side: "long", entryPrice: 100, baseSize: 1, margin: 10, maintenanceMarginRatio: 1 }),
    ).toBeNull();
  });

  it("flags a position that is born liquidated", () => {
    expect(bornLiquidated({ notional: 100, margin: 5, openFee: 0, maintenanceMarginRatio: 0.05 })).toBe(true);
    expect(bornLiquidated({ notional: 100, margin: 10, openFee: 0, maintenanceMarginRatio: 0.05 })).toBe(false);
  });
});

describe("funding accrual", () => {
  it("charges a long and pays a short on a positive signed rate", () => {
    const shared = {
      baseSize: 2,
      markPrice: 100,
      hours: 24,
      mode: "signed" as const,
      hourlyLongPays: 0.00001,
      longBorrowHourly: null,
      shortBorrowHourly: null,
    };
    expect(fundingPayment({ ...shared, side: "long" })).toBeCloseTo(0.048, 10);
    expect(fundingPayment({ ...shared, side: "short" })).toBeCloseTo(-0.048, 10);
  });

  it("charges both Jupiter sides their own borrow and never pays them", () => {
    const long = fundingPayment({
      side: "long",
      baseSize: 1,
      markPrice: 50,
      hours: 24,
      mode: "borrow",
      hourlyLongPays: null,
      longBorrowHourly: 0.000014,
      shortBorrowHourly: 0.000005,
    });
    const short = fundingPayment({
      side: "short",
      baseSize: 1,
      markPrice: 50,
      hours: 24,
      mode: "borrow",
      hourlyLongPays: null,
      longBorrowHourly: 0.000014,
      shortBorrowHourly: 0.000005,
    });
    expect(long).toBeCloseTo(50 * 0.000014 * 24, 10);
    expect(short).toBeCloseTo(50 * 0.000005 * 24, 10);
    expect(short).toBeGreaterThan(0);
  });

  it("does not accrue over a non-positive window", () => {
    expect(
      fundingPayment({
        side: "long",
        baseSize: 1,
        markPrice: 100,
        hours: 0,
        mode: "signed",
        hourlyLongPays: 0.01,
        longBorrowHourly: null,
        shortBorrowHourly: null,
      }),
    ).toBe(0);
  });
});

describe("sizing and published-rate conversions", () => {
  it("caps size so margin plus fee stays inside the risk budget", () => {
    const base = maxBaseForRisk({
      equity: 10_000,
      riskFraction: 0.01,
      price: 50,
      leverage: 10,
      takerFee: 0.0006,
    });
    const notional = base * 50;
    const margin = notional / 10;
    const fee = notional * 0.0006;
    expect(margin + fee).toBeCloseTo(100, 6);
  });

  it("converts the verified Velocity prints into the same hourly fraction", () => {
    const fromLive = velocityLongPaysFraction(-0.00125);
    const fromHistory = velocityHistoricalLongPays(0.000704958, 56.393137);
    expect(fromLive).toBeCloseTo(0.0000125, 10);
    expect(fromHistory!).toBeCloseTo(0.0000125008, 8);
    expect(hourlyFractionToApr(fromLive)).toBeCloseTo(0.1095, 4);
  });

  it("treats Jupiter borrow percent as percent per hour", () => {
    const hourly = jupiterBorrowHourlyFraction(0.0014);
    expect(hourly).toBeCloseTo(0.000014, 12);
    expect(hourlyFractionToApr(hourly!)).toBeCloseTo(0.12264, 5);
  });

  it("floors, impacts, and caps slippage", () => {
    expect(slippageBps({ notionalUsd: 100, liquidityUsd: 10_000_000, floorBps: 8, capBps: 150 })).toBe(8);
    expect(slippageBps({ notionalUsd: 500, liquidityUsd: 100_000, floorBps: 2, capBps: 94 })).toBeCloseTo(50, 6);
    expect(slippageBps({ notionalUsd: 1_000_000, liquidityUsd: 100_000, floorBps: 2, capBps: 94 })).toBe(94);
    expect(slippageBps({ notionalUsd: 100, liquidityUsd: null, floorBps: 8, capBps: 150 })).toBe(150);
  });

  it("counts hours of funding needed to pay a round trip", () => {
    const hours = hoursToEarnRoundTrip(0.0000125, 0.0002, 0.0008);
    expect(hours).toBeCloseTo((2 * 0.001) / 0.0000125, 6);
  });
});
