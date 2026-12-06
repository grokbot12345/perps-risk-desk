import { maxDrawdown, mean, sampleStdev, sharpeFromHourly, tStat } from "./risk";
import type { HistoryBar } from "./types";

export interface PreparedBar {
  ts: number;
  close: number;
  oracle: number | null;
  fundingLongPays: number;
}

export interface StrategyParams {
  /** Enter only when |funding APR| exceeds this percent. */
  thresholdApr: number;
  /** Lookback, in hours, for the trend filter. */
  smaHours: number;
}

export interface WindowStats {
  fromTs: number | null;
  toTs: number | null;
  hours: number;
  trades: number;
  netReturn: number | null;
  sharpe: number | null;
  tStat: number | null;
  maxDrawdown: number | null;
  endingEquity: number | null;
}

export interface GateResult {
  id: string;
  label: string;
  pass: boolean;
  detail: string;
}

export type Verdict = "not_proven" | "gates_passed" | "insufficient_data";

export interface BacktestResult {
  verdict: Verdict;
  headline: string;
  explanation: string;
  params: StrategyParams | null;
  train: WindowStats | null;
  test: WindowStats | null;
  gates: GateResult[];
  testCurve: { ts: number; equity: number }[];
  hoursInSample: number;
  fromTs: number | null;
  toTs: number | null;
  roundTripBps: number;
}

export const THRESHOLD_GRID = [0, 10, 25, 50, 100];
export const SMA_GRID = [24, 48, 96];
export const TEST_SECONDS = 14 * 24 * 60 * 60;
export const MIN_HISTORY_SECONDS = 21 * 24 * 60 * 60;

export function prepareBars(bars: HistoryBar[]): PreparedBar[] {
  const byHour = new Map<number, PreparedBar>();
  for (const bar of bars) {
    if (!Number.isFinite(bar.ts) || !(bar.close > 0) || !Number.isFinite(bar.fundingLongPays)) continue;
    byHour.set(bar.ts, {
      ts: bar.ts,
      close: bar.close,
      oracle: bar.oracle != null && bar.oracle > 0 ? bar.oracle : null,
      fundingLongPays: bar.fundingLongPays,
    });
  }
  return [...byHour.values()].sort((a, b) => a.ts - b.ts);
}

/**
 * Desired position on bar index i, using only closes at or before i.
 * +1 long, −1 short, 0 flat.
 *
 * Short when longs are paying more than the threshold and the lookback
 * return is not positive (do not collect funding by shorting a rally).
 * Long when shorts are paying and the lookback return is not negative.
 */
export function desiredPosition(bars: PreparedBar[], index: number, params: StrategyParams): -1 | 0 | 1 {
  const lookback = params.smaHours;
  if (index < lookback) return 0;
  const now = bars[index]!;
  const then = bars[index - lookback]!;
  if (!(then.close > 0)) return 0;
  const lookbackReturn = now.close / then.close - 1;
  const apr = now.fundingLongPays * 24 * 365 * 100;
  if (apr > params.thresholdApr && lookbackReturn <= 0) return -1;
  if (apr < -params.thresholdApr && lookbackReturn >= 0) return 1;
  return 0;
}

interface Step {
  ts: number;
  net: number;
  position: -1 | 0 | 1;
  prev: -1 | 0 | 1;
}

export function simulate(bars: PreparedBar[], params: StrategyParams, feeRate: number, slippageRate: number): Step[] {
  const steps: Step[] = [];
  let position: -1 | 0 | 1 = 0;
  for (let i = 1; i < bars.length; i++) {
    const next = desiredPosition(bars, i, params);
    const priceReturn = bars[i]!.close / bars[i - 1]!.close - 1;
    const fundingReturn = -next * bars[i]!.fundingLongPays;
    const turnover = Math.abs(next - position);
    const cost = turnover * (Math.max(0, feeRate) + Math.max(0, slippageRate));
    const gross = next * priceReturn + fundingReturn;
    steps.push({ ts: bars[i]!.ts, net: gross - cost, position: next, prev: position });
    position = next;
  }
  return steps;
}

export function statsFor(steps: Step[]): WindowStats {
  if (steps.length === 0) {
    return {
      fromTs: null,
      toTs: null,
      hours: 0,
      trades: 0,
      netReturn: null,
      sharpe: null,
      tStat: null,
      maxDrawdown: null,
      endingEquity: null,
    };
  }
  const returns = steps.map((step) => step.net);
  let equity = 1;
  const curve = [1];
  for (const value of returns) {
    equity *= 1 + value;
    curve.push(equity);
  }
  let trades = 0;
  for (const step of steps) {
    const opened = step.prev === 0 && step.position !== 0;
    const flipped = step.prev !== 0 && step.position !== 0 && step.prev !== step.position;
    if (opened || flipped) trades += 1;
  }
  return {
    fromTs: steps[0]!.ts,
    toTs: steps[steps.length - 1]!.ts,
    hours: steps.length,
    trades,
    netReturn: equity - 1,
    sharpe: sharpeFromHourly(returns),
    tStat: tStat(returns),
    maxDrawdown: maxDrawdown(curve),
    endingEquity: equity,
  };
}

export function equityCurve(steps: Step[]): { ts: number; equity: number }[] {
  let equity = 1;
  const curve: { ts: number; equity: number }[] = [];
  for (const step of steps) {
    equity *= 1 + step.net;
    curve.push({ ts: step.ts, equity });
  }
  return curve;
}

function pickParams(bars: PreparedBar[], trainUntilTs: number, feeRate: number, slippageRate: number): StrategyParams {
  let best: StrategyParams = { thresholdApr: THRESHOLD_GRID[0]!, smaHours: SMA_GRID[0]! };
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const thresholdApr of THRESHOLD_GRID) {
    for (const smaHours of SMA_GRID) {
      const params = { thresholdApr, smaHours };
      const trainSteps = simulate(bars, params, feeRate, slippageRate).filter((step) => step.ts < trainUntilTs);
      const stats = statsFor(trainSteps);
      const sharpe = stats.sharpe ?? Number.NEGATIVE_INFINITY;
      const score = stats.trades >= 6 && Number.isFinite(sharpe) ? sharpe : -1_000 + stats.trades;
      if (score > bestScore) {
        bestScore = score;
        best = params;
      }
    }
  }
  return best;
}

function fmtPct(value: number | null, digits = 1): string {
  if (value == null || !Number.isFinite(value)) return "n/a";
  return `${(value * 100).toFixed(digits)}%`;
}

export function runBacktest(input: {
  bars: HistoryBar[];
  feeRate: number;
  slippageRate: number;
}): BacktestResult {
  const bars = prepareBars(input.bars);
  const roundTripBps = 2 * (Math.max(0, input.feeRate) + Math.max(0, input.slippageRate)) * 10_000;
  const emptyStats = statsFor([]);
  const base: BacktestResult = {
    verdict: "insufficient_data",
    headline: "Not enough public history",
    explanation: "The public funding archive did not yield a long enough joined sample to score.",
    params: null,
    train: null,
    test: null,
    gates: [],
    testCurve: [],
    hoursInSample: bars.length,
    fromTs: bars[0]?.ts ?? null,
    toTs: bars[bars.length - 1]?.ts ?? null,
    roundTripBps,
  };

  if (bars.length < 48) return base;
  const span = bars[bars.length - 1]!.ts - bars[0]!.ts;
  const testStart = bars[bars.length - 1]!.ts - TEST_SECONDS;
  if (span < MIN_HISTORY_SECONDS) {
    return {
      ...base,
      explanation: `Joined history covers ${Math.round(span / 86400)} days. The desk wants 21 days before it will even fail a strategy properly.`,
    };
  }

  const params = pickParams(bars, testStart, input.feeRate, input.slippageRate);
  const steps = simulate(bars, params, input.feeRate, input.slippageRate);
  const train = statsFor(steps.filter((step) => step.ts < testStart));
  const testSteps = steps.filter((step) => step.ts >= testStart);
  const test = statsFor(testSteps);
  const curve = equityCurve(testSteps);

  const gates: GateResult[] = [
    {
      id: "history",
      label: "At least 21 days of joined public history",
      pass: span >= MIN_HISTORY_SECONDS,
      detail: `${Math.round(span / 86400)} days, ${bars.length} hourly bars`,
    },
    {
      id: "window",
      label: "Last 14 days held out of the parameter search",
      pass: test.hours >= 24 * 7,
      detail: test.hours > 0 ? `${test.hours} test hours` : "no test hours",
    },
    {
      id: "trades",
      label: "At least 8 position changes in the test window",
      pass: test.trades >= 8,
      detail: `${test.trades} entries or flips`,
    },
    {
      id: "return",
      label: "Test net return after costs is positive",
      pass: (test.netReturn ?? -1) > 0,
      detail: fmtPct(test.netReturn),
    },
    {
      id: "sharpe",
      label: "Test Sharpe at least 1",
      pass: (test.sharpe ?? -Infinity) >= 1,
      detail: test.sharpe == null ? "n/a" : test.sharpe.toFixed(2),
    },
    {
      id: "tstat",
      label: "Test t-stat at least 2",
      pass: (test.tStat ?? -Infinity) >= 2,
      detail: test.tStat == null ? "n/a" : test.tStat.toFixed(2),
    },
    {
      id: "drawdown",
      label: "Test max drawdown at most 20%",
      pass: test.maxDrawdown != null && test.maxDrawdown <= 0.2,
      detail: fmtPct(test.maxDrawdown),
    },
    {
      id: "same-sign",
      label: "Train return is positive and the same sign as the test",
      pass: (train.netReturn ?? -1) > 0 && (test.netReturn ?? -1) > 0,
      detail: `train ${fmtPct(train.netReturn)}, test ${fmtPct(test.netReturn)}`,
    },
  ];

  const failed = gates.filter((gate) => !gate.pass);
  const passed = failed.length === 0;
  const verdict: Verdict = passed ? "gates_passed" : "not_proven";
  const headline = passed ? "Gates passed on this sample" : "Not proven";
  const explanation = passed
    ? "Every pre-registered gate passed on the holdout window. That is not a license to trade it. The sample is short, the book is thin, and one window is not a process."
    : `The default result. Failed: ${failed.map((gate) => gate.label.toLowerCase()).join("; ")}.`;

  return {
    verdict,
    headline,
    explanation,
    params,
    train,
    test: test.hours === 0 ? emptyStats : test,
    gates,
    testCurve: curve,
    hoursInSample: bars.length,
    fromTs: bars[0]!.ts,
    toTs: bars[bars.length - 1]!.ts,
    roundTripBps,
  };
}

export function describeParams(params: StrategyParams): string {
  const threshold =
    params.thresholdApr === 0
      ? "any non-zero funding rate"
      : `funding APR beyond ${params.thresholdApr}%`;
  return `${threshold}, with a ${params.smaHours}-hour trend filter`;
}

export { mean, sampleStdev };
