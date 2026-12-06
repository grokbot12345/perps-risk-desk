import type { Side } from "./types";

export const HOURS_PER_YEAR = 24 * 365;

/**
 * Isolated liquidation prices.
 *
 * Maintenance is charged on notional at the liquidation price.
 * Open fee is taken out of posted margin before the price is solved,
 * so the level is closer to entry than a fee-free account.
 *
 * Long:  (entry × size − margin) / (size × (1 − maintenance))
 * Short: (entry × size + margin) / (size × (1 + maintenance))
 *
 * Returns null when the inputs cannot produce a positive finite price
 * (for example maintenance ≥ 100%, or a long that is already through zero).
 */
export function liquidationPrice(input: {
  side: Side;
  entryPrice: number;
  baseSize: number;
  margin: number;
  maintenanceMarginRatio: number;
}): number | null {
  const { side, entryPrice, baseSize, margin, maintenanceMarginRatio: mmr } = input;
  if (!(entryPrice > 0) || !(baseSize > 0) || !(margin >= 0)) return null;
  if (!(mmr >= 0) || mmr >= 1) return null;

  if (side === "long") {
    const price = (entryPrice * baseSize - margin) / (baseSize * (1 - mmr));
    return price > 0 && Number.isFinite(price) ? price : null;
  }

  const price = (entryPrice * baseSize + margin) / (baseSize * (1 + mmr));
  return price > 0 && Number.isFinite(price) ? price : null;
}

/** Positive means the liquidation price is on the losing side of entry. */
export function distanceToLiquidation(side: Side, entryPrice: number, liquidation: number | null): number | null {
  if (liquidation == null || !(entryPrice > 0) || !Number.isFinite(liquidation)) return null;
  return side === "long" ? (entryPrice - liquidation) / entryPrice : (liquidation - entryPrice) / entryPrice;
}

/**
 * Cash the trader pays over `hours`. Positive means the trader pays.
 *
 * Signed venues (Velocity): `hourlyLongPays` is the fraction of notional
 * longs pay per hour. Shorts receive that amount.
 * Borrow venues (Jupiter perps): each side pays its own borrow fraction.
 * Neither side is paid by the other.
 */
export function fundingPayment(input: {
  side: Side;
  baseSize: number;
  markPrice: number;
  hours: number;
  mode: "signed" | "borrow";
  hourlyLongPays: number | null;
  longBorrowHourly: number | null;
  shortBorrowHourly: number | null;
}): number {
  const { side, baseSize, markPrice, hours, mode } = input;
  if (!(baseSize > 0) || !(markPrice > 0) || !(hours > 0)) return 0;
  const notional = baseSize * markPrice;

  if (mode === "borrow") {
    const rate = side === "long" ? input.longBorrowHourly : input.shortBorrowHourly;
    if (rate == null || !Number.isFinite(rate) || rate <= 0) return 0;
    return notional * rate * hours;
  }

  const rate = input.hourlyLongPays;
  if (rate == null || !Number.isFinite(rate)) return 0;
  const sign = side === "long" ? 1 : -1;
  return notional * rate * hours * sign;
}

export function fundingPerDay(input: Omit<Parameters<typeof fundingPayment>[0], "hours">): number {
  return fundingPayment({ ...input, hours: 24 });
}

/**
 * Largest base size whose initial margin plus open fee stays inside
 * `riskFraction` of equity. This is the loss if the position is liquidated
 * and the posted margin does not come back.
 */
export function maxBaseForRisk(input: {
  equity: number;
  riskFraction: number;
  price: number;
  leverage: number;
  takerFee: number;
}): number {
  const { equity, riskFraction, price, leverage, takerFee } = input;
  if (!(equity > 0) || !(riskFraction > 0) || !(price > 0) || !(leverage > 0)) return 0;
  const fee = Math.max(0, takerFee);
  const budget = equity * riskFraction;
  const costPerBase = price * (1 / leverage + fee);
  if (!(costPerBase > 0)) return 0;
  return budget / costPerBase;
}

export function initialMargin(notional: number, leverage: number): number | null {
  if (!(notional > 0) || !(leverage > 0)) return null;
  return notional / leverage;
}

/** True when posted margin (after the open fee) is already at or under maintenance. */
export function bornLiquidated(input: {
  notional: number;
  margin: number;
  openFee: number;
  maintenanceMarginRatio: number;
}): boolean {
  const remaining = input.margin - Math.max(0, input.openFee);
  return remaining <= input.notional * input.maintenanceMarginRatio;
}

/**
 * Slippage in basis points. Impact is notional / side liquidity.
 * The floor is the minimum cross even for a tiny order. The cap stops a
 * thin book from printing an absurd fill while still showing that the
 * order is expensive.
 */
export function slippageBps(input: {
  notionalUsd: number;
  liquidityUsd: number | null;
  floorBps: number;
  capBps: number;
}): number {
  const floor = Math.max(0, input.floorBps);
  const cap = Math.max(floor, input.capBps);
  if (!(input.liquidityUsd != null && input.liquidityUsd > 0) || !(input.notionalUsd > 0)) {
    return cap;
  }
  const impact = (input.notionalUsd / input.liquidityUsd) * 10_000;
  return Math.min(cap, Math.max(floor, impact));
}

export function fillPrice(input: { side: Side; mark: number; slippageBps: number; closing?: boolean }): number {
  const slip = input.mark * (Math.max(0, input.slippageBps) / 10_000);
  const buying = input.closing ? input.side === "short" : input.side === "long";
  return buying ? input.mark + slip : input.mark - slip;
}

/** Velocity live field is the cashflow *to longs*, in percent per hour. */
export function velocityLongPaysFraction(longCashflowPercentPerHour: number): number {
  return -longCashflowPercentPerHour / 100;
}

/** Historical Velocity row: quote paid per 1 base, divided by the oracle TWAP. */
export function velocityHistoricalLongPays(fundingRateQuotePerBase: number, oracleTwap: number): number | null {
  if (!(oracleTwap > 0) || !Number.isFinite(fundingRateQuotePerBase)) return null;
  return fundingRateQuotePerBase / oracleTwap;
}

/** Jupiter `*BorrowRatePercent` is percent per hour (0.0014 means 0.0014%/hour). */
export function jupiterBorrowHourlyFraction(borrowRatePercent: number): number | null {
  if (!Number.isFinite(borrowRatePercent)) return null;
  return borrowRatePercent / 100;
}

export function hourlyFractionToApr(hourlyFraction: number): number {
  return hourlyFraction * HOURS_PER_YEAR;
}

export function hoursToEarnRoundTrip(hourlyFundingAbs: number, feeRate: number, slippageRate: number): number | null {
  if (!(hourlyFundingAbs > 0)) return null;
  const roundTrip = 2 * (Math.max(0, feeRate) + Math.max(0, slippageRate));
  if (!(roundTrip > 0)) return 0;
  return roundTrip / hourlyFundingAbs;
}

export function basisBps(mark: number, reference: number | null): number | null {
  if (reference == null || !(reference > 0) || !Number.isFinite(mark)) return null;
  return ((mark - reference) / reference) * 10_000;
}

export function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  let sum = 0;
  for (const value of values) {
    if (!Number.isFinite(value)) return null;
    sum += value;
  }
  return sum / values.length;
}

export function sampleStdev(values: number[]): number | null {
  if (values.length < 2) return null;
  const avg = mean(values);
  if (avg == null) return null;
  let acc = 0;
  for (const value of values) acc += (value - avg) ** 2;
  return Math.sqrt(acc / (values.length - 1));
}

export function tStat(values: number[]): number | null {
  const avg = mean(values);
  const sd = sampleStdev(values);
  if (avg == null) return null;
  if (sd == null) return null;
  if (sd === 0) return avg === 0 ? 0 : avg > 0 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
  return avg / (sd / Math.sqrt(values.length));
}

export function sharpeFromHourly(values: number[]): number | null {
  const avg = mean(values);
  const sd = sampleStdev(values);
  if (avg == null || sd == null || sd === 0) return null;
  return (avg / sd) * Math.sqrt(HOURS_PER_YEAR);
}

export function maxDrawdown(equity: number[]): number | null {
  if (equity.length === 0) return null;
  let peak = equity[0]!;
  let maxDd = 0;
  for (const point of equity) {
    if (!Number.isFinite(point)) return null;
    if (point > peak) peak = point;
    if (peak > 0) maxDd = Math.max(maxDd, (peak - point) / peak);
  }
  return maxDd;
}
