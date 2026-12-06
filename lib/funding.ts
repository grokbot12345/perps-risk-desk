/**
 * Funding-rate and basis math for the CoinGecko monitor.
 *
 * Units, so nobody has to guess:
 * - CoinGecko `funding_rate` is a PERCENT per funding interval (0.01 means 0.01%).
 * - CoinGecko `index_basis_percentage` is (index - last) / index * 100, so it is
 *   positive when the perp trades BELOW its index. This file reports the opposite,
 *   more common sign: premium = (last - index) / index * 100, positive when the perp
 *   is rich.
 * - Annualized funding is simple (not compounded): rate% x periods/day x 365.
 * Everything here is pure so it can be unit tested.
 */

export type FlagLevel = "watch" | "alert";

export interface Flag {
  level: FlagLevel;
  code: "premium" | "spot_basis" | "dex_basis" | "funding" | "funding_spread" | "dex_vs_spot" | "venue_gap" | "stale";
  message: string;
}

/** Thresholds for divergence flags. All in percent or percentage points. */
export const THRESHOLDS = {
  /** |perp last vs its own venue index|, % */
  premiumWatchPct: 0.1,
  premiumAlertPct: 0.25,
  /** |perp USD price vs CoinGecko aggregated spot or Solana DEX spot|, % */
  spotBasisWatchPct: 0.25,
  spotBasisAlertPct: 0.5,
  /** |annualized funding|, % per year */
  fundingAprWatchPct: 20,
  fundingAprAlertPct: 50,
  /** max - min annualized funding across fresh venues for one asset, percentage points */
  fundingSpreadWatchPp: 15,
  fundingSpreadAlertPp: 30,
  /** |Solana DEX SOL/USDC vs CoinGecko aggregated SOL spot|, % */
  dexVsSpotWatchPct: 0.3,
  dexVsSpotAlertPct: 0.6,
  /** |one venue's perp USD price vs the median across venues|, % (same-snapshot comparison) */
  venueGapWatchPct: 0.2,
  venueGapAlertPct: 0.5,
  /** Venue-gap flags need the venue's last trade within this many seconds of the median trade time. */
  venueGapMaxSkewSec: 120,
  /** Two prints further apart than this are not compared for divergence flags. */
  maxCompareGapSec: 300,
  /** A ticker that has not traded for this long is shown but left out of cross-venue stats. */
  staleTickerSec: 2 * 60 * 60,
} as const;

/** Perp premium to its own index, % (positive = perp rich). */
export function premiumPct(last: number, index: number): number | null {
  if (!Number.isFinite(last) || !Number.isFinite(index) || index <= 0 || last <= 0) return null;
  return ((last - index) / index) * 100;
}

/** Convert CoinGecko's index_basis_percentage to the premium sign used here. */
export function premiumFromCoinGeckoBasis(indexBasisPct: number | null | undefined): number | null {
  if (indexBasisPct == null || !Number.isFinite(indexBasisPct)) return null;
  return indexBasisPct === 0 ? 0 : -indexBasisPct;
}

/** Price gap of `price` over `reference`, % (positive = price above reference). */
export function gapPct(price: number | null | undefined, reference: number | null | undefined): number | null {
  if (price == null || reference == null) return null;
  if (!Number.isFinite(price) || !Number.isFinite(reference) || reference <= 0 || price <= 0) return null;
  return ((price - reference) / reference) * 100;
}

/** Funding periods per day for an interval in hours. */
export function periodsPerDay(intervalHours: number): number {
  if (!(intervalHours > 0)) throw new Error("intervalHours must be positive");
  return 24 / intervalHours;
}

/** Percent per interval -> percent per hour. */
export function fundingPctPerHour(ratePctPerInterval: number, intervalHours: number): number {
  return ratePctPerInterval / intervalHours;
}

/** Percent per interval -> simple annualized percent (365 days, no compounding). */
export function annualizeFundingPct(ratePctPerInterval: number, intervalHours: number): number {
  return ratePctPerInterval * periodsPerDay(intervalHours) * 365;
}

/** Percent per interval -> percent per 8 hours, the most common quoting convention. */
export function fundingPctPer8h(ratePctPerInterval: number, intervalHours: number): number {
  return (ratePctPerInterval / intervalHours) * 8;
}

/**
 * What one printed rounding step (e.g. 0.001%) is worth annualized.
 * CoinGecko's per-exchange endpoint rounds funding to three decimals of a percent.
 */
export function aprResolutionPct(stepPct: number, intervalHours: number): number {
  return annualizeFundingPct(stepPct, intervalHours);
}

/** Decimal places a number was printed with (0.001 -> 3, 0.007873 -> 6). */
export function printedDecimals(value: number): number {
  if (!Number.isFinite(value) || Number.isInteger(value)) return 0;
  const text = Math.abs(value).toString();
  if (text.includes("e-")) {
    const [mantissa, exp] = text.split("e-");
    const mantissaDecimals = (mantissa.split(".")[1] ?? "").length;
    return mantissaDecimals + Number(exp);
  }
  return (text.split(".")[1] ?? "").length;
}

/**
 * Funding owed over `hours` on a notional, in quote units. Positive means a long pays.
 * A short has the opposite sign.
 */
export function fundingCost(notional: number, ratePctPerInterval: number, intervalHours: number, hours: number): number {
  return notional * (fundingPctPerHour(ratePctPerInterval, intervalHours) / 100) * hours;
}

export function median(values: number[]): number | null {
  const clean = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (clean.length === 0) return null;
  const mid = Math.floor(clean.length / 2);
  return clean.length % 2 ? clean[mid] : (clean[mid - 1] + clean[mid]) / 2;
}

/** Open-interest-weighted mean. Rows with no OI are ignored. */
export function weightedMean(items: Array<{ value: number; weight: number | null }>): number | null {
  let num = 0;
  let den = 0;
  for (const item of items) {
    if (item.weight == null || !(item.weight > 0) || !Number.isFinite(item.value)) continue;
    num += item.value * item.weight;
    den += item.weight;
  }
  return den > 0 ? num / den : null;
}

export function levelFor(absValue: number, watch: number, alert: number): FlagLevel | null {
  if (!Number.isFinite(absValue)) return null;
  if (absValue >= alert) return "alert";
  if (absValue >= watch) return "watch";
  return null;
}

/** Seconds between two unix-second timestamps; null when either is missing. */
export function gapSec(a: number | null | undefined, b: number | null | undefined): number | null {
  if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.abs(a - b);
}

export interface RowFlagInput {
  premiumPct: number | null;
  fundingAprPct: number | null;
  spotBasisPct: number | null;
  spotGapSec: number | null;
  dexBasisPct: number | null;
  dexGapSec: number | null;
  ageSec: number | null;
}

function fmt(value: number, digits = 2): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(digits)}`;
}

/** Divergence flags for one venue row. Spot comparisons need prints within maxCompareGapSec. */
export function rowFlags(input: RowFlagInput, t = THRESHOLDS): Flag[] {
  const flags: Flag[] = [];
  if (input.ageSec != null && input.ageSec > t.staleTickerSec) {
    flags.push({ level: "watch", code: "stale", message: `Last trade ${Math.round(input.ageSec / 60)} min ago; left out of cross-venue stats.` });
    return flags;
  }
  if (input.premiumPct != null) {
    const level = levelFor(Math.abs(input.premiumPct), t.premiumWatchPct, t.premiumAlertPct);
    if (level) flags.push({ level, code: "premium", message: `Perp ${fmt(input.premiumPct, 3)}% vs its own index.` });
  }
  if (input.fundingAprPct != null) {
    const level = levelFor(Math.abs(input.fundingAprPct), t.fundingAprWatchPct, t.fundingAprAlertPct);
    if (level) {
      flags.push({
        level,
        code: "funding",
        message: `Funding ${fmt(input.fundingAprPct, 1)}%/yr annualized (${input.fundingAprPct > 0 ? "longs pay" : "shorts pay"}).`,
      });
    }
  }
  if (input.spotBasisPct != null && input.spotGapSec != null && input.spotGapSec <= t.maxCompareGapSec) {
    const level = levelFor(Math.abs(input.spotBasisPct), t.spotBasisWatchPct, t.spotBasisAlertPct);
    if (level) flags.push({ level, code: "spot_basis", message: `Perp ${fmt(input.spotBasisPct, 3)}% vs CoinGecko spot.` });
  }
  if (input.dexBasisPct != null && input.dexGapSec != null && input.dexGapSec <= t.maxCompareGapSec) {
    const level = levelFor(Math.abs(input.dexBasisPct), t.spotBasisWatchPct, t.spotBasisAlertPct);
    if (level) flags.push({ level, code: "dex_basis", message: `Perp ${fmt(input.dexBasisPct, 3)}% vs Solana DEX SOL/USDC.` });
  }
  return flags;
}

/** Spread of annualized funding across venues, percentage points, with the two ends. */
export function fundingSpread<T extends { fundingAprPct: number | null }>(rows: T[]): { spreadPp: number; high: T; low: T } | null {
  const usable = rows.filter((row) => row.fundingAprPct != null && Number.isFinite(row.fundingAprPct));
  if (usable.length < 2) return null;
  let high = usable[0];
  let low = usable[0];
  for (const row of usable) {
    if ((row.fundingAprPct as number) > (high.fundingAprPct as number)) high = row;
    if ((row.fundingAprPct as number) < (low.fundingAprPct as number)) low = row;
  }
  return { spreadPp: (high.fundingAprPct as number) - (low.fundingAprPct as number), high, low };
}

export function spreadFlag(spreadPp: number | null, t = THRESHOLDS): FlagLevel | null {
  if (spreadPp == null) return null;
  return levelFor(Math.abs(spreadPp), t.fundingSpreadWatchPp, t.fundingSpreadAlertPp);
}
