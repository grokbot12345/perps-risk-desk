import { describe, expect, it } from "vitest";
import { prepareBars, runBacktest } from "../lib/backtest";
import type { HistoryBar } from "../lib/types";

function flat(hours: number, funding: number): HistoryBar[] {
  const start = 1_700_000_000;
  return Array.from({ length: hours }, (_, index) => ({
    ts: start + index * 3600,
    close: 100,
    oracle: 100,
    fundingLongPays: funding,
  }));
}

function craftedEdge(): HistoryBar[] {
  const start = 1_700_000_000;
  const hours = 24 * 40;
  const bars: HistoryBar[] = [];
  let price = 100;
  for (let index = 0; index < hours; index++) {
    const phase = Math.floor(index / 24) % 2;
    const fundingLongPays = phase === 0 ? 0.0005 : -0.0005;
    price = Math.max(50, price + (phase === 0 ? -0.02 : 0.02));
    bars.push({ ts: start + index * 3600, close: price, oracle: price, fundingLongPays });
  }
  return bars;
}

describe("honest backtest", () => {
  it("drops bars that have no tradeable close", () => {
    const bars = prepareBars([
      { ts: 3600, close: 0, oracle: 1, fundingLongPays: 0.01 },
      { ts: 7200, close: 10, oracle: 10, fundingLongPays: 0.01 },
      { ts: 7200, close: 11, oracle: 11, fundingLongPays: 0.02 },
    ]);
    expect(bars).toHaveLength(1);
    expect(bars[0]!.close).toBe(11);
  });

  it("says not proven, rather than inventing an edge, when funding is zero", () => {
    const result = runBacktest({ bars: flat(24 * 30, 0), feeRate: 0.0002, slippageRate: 0.0008 });
    expect(result.verdict).toBe("not_proven");
    expect(result.headline).toBe("Not proven");
    expect(result.gates.some((gate) => !gate.pass)).toBe(true);
  });

  it("refuses a short archive", () => {
    const result = runBacktest({ bars: flat(24 * 10, 0.0001), feeRate: 0, slippageRate: 0 });
    expect(result.verdict).toBe("insufficient_data");
  });

  it("can pass the gates on a sample built to clear them", () => {
    const result = runBacktest({ bars: craftedEdge(), feeRate: 0.0001, slippageRate: 0.0001 });
    expect(result.verdict).toBe("gates_passed");
    expect(result.test?.trades).toBeGreaterThanOrEqual(8);
    expect(result.test?.netReturn ?? 0).toBeGreaterThan(0);
    expect(result.params).not.toBeNull();
  });

  it("lets round-trip costs knock a thin funding edge back to not proven", () => {
    const costly = runBacktest({ bars: craftedEdge(), feeRate: 0.02, slippageRate: 0.02 });
    expect(costly.verdict).toBe("not_proven");
    const free = runBacktest({ bars: craftedEdge(), feeRate: 0, slippageRate: 0 });
    expect((free.test?.netReturn ?? 0) > (costly.test?.netReturn ?? 0)).toBe(true);
  });
});
