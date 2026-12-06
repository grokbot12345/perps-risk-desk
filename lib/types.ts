export type VenueId = "jupiter-perps" | "velocity";
export type Side = "long" | "short";
export type FundingMode = "signed" | "borrow";

/** One normalized perp market. Numbers are human units (USD, fraction, bps). */
export interface DeskMarket {
  id: string;
  venue: VenueId;
  venueLabel: string;
  symbol: string;
  base: string;
  mark: number;
  /** Oracle when the venue publishes one, otherwise a spot reference. */
  referencePrice: number | null;
  referenceLabel: string;
  basisBps: number | null;
  fundingMode: FundingMode;
  /**
   * Signed venues only. Fraction of notional per hour that longs pay
   * (positive means longs pay shorts).
   */
  hourlyLongPays: number | null;
  /** Borrow venues: fraction of notional per hour that side pays the pool. */
  longBorrowHourly: number | null;
  shortBorrowHourly: number | null;
  /** 24h average of hourlyLongPays, when the venue publishes one. */
  hourlyLongPays24h: number | null;
  oiLongUsd: number | null;
  oiShortUsd: number | null;
  volume24hUsd: number | null;
  /** Taker / open fee as a fraction of notional. Applied on open and on close. */
  takerFee: number;
  maxLeverage: number;
  maintenanceMarginRatio: number;
  longLiquidityUsd: number | null;
  shortLiquidityUsd: number | null;
  slippageFloorBps: number;
  slippageCapBps: number;
  assumption: string;
}

export interface MarketsPayload {
  fetchedAt: string;
  stale: boolean;
  fromFallback: boolean;
  errors: string[];
  markets: DeskMarket[];
}

export interface HistoryBar {
  /** Hour bucket, unix seconds. */
  ts: number;
  close: number;
  oracle: number | null;
  /** Fraction of notional this hour that longs pay. */
  fundingLongPays: number;
}

export interface HistoryPayload {
  symbol: string;
  venue: "velocity";
  fetchedAt: string;
  stale: boolean;
  fromFallback: boolean;
  errors: string[];
  takerFee: number;
  note: string;
  bars: HistoryBar[];
}
