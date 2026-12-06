import {
  basisBps,
  jupiterBorrowHourlyFraction,
  velocityHistoricalLongPays,
  velocityLongPaysFraction,
} from "./risk";
import type { DeskMarket, HistoryBar } from "./types";

interface VelocityMarketRaw {
  symbol?: string;
  marketType?: string;
  status?: string;
  baseAsset?: string;
  oraclePrice?: string | number;
  markPrice?: string | number;
  price?: string | number;
  quoteVolume?: string | number;
  openInterest?: { long?: string | number; short?: string | number };
  fundingRate?: { long?: string | number; short?: string | number };
  fundingRate24h?: string | number;
  fees?: { taker?: number; maker?: number };
  limits?: { leverage?: { max?: number } };
}

function num(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

const USD_SCALE = 1_000_000;

/**
 * Jupiter USD fields on jlp-info (guaranteedUsd, globalShortSizes) are 6-decimal ints.
 */
export function jupiterUsd(raw: unknown): number | null {
  const value = num(raw);
  if (value == null) return null;
  return value / USD_SCALE;
}

export function parseVelocityMarkets(raw: unknown): DeskMarket[] {
  const markets = raw && typeof raw === "object" && "markets" in raw ? (raw as { markets: unknown }).markets : null;
  if (!Array.isArray(markets)) return [];
  const out: DeskMarket[] = [];
  for (const item of markets) {
    if (!item || typeof item !== "object") continue;
    const row = item as VelocityMarketRaw;
    if (row.marketType !== "perp" || row.status !== "active" || !row.symbol) continue;
    const mark = num(row.markPrice) ?? num(row.price);
    const oracle = num(row.oraclePrice);
    if (mark == null || !(mark > 0)) continue;
    const maxLeverage = num(row.limits?.leverage?.max) ?? 5;
    const longPaysPct = num(row.fundingRate?.long);
    const hourlyLongPays = longPaysPct == null ? null : velocityLongPaysFraction(longPaysPct);
    const avgPct = num(row.fundingRate24h);
    const hourlyLongPays24h = avgPct == null ? null : velocityLongPaysFraction(avgPct);
    const oiLongBase = num(row.openInterest?.long);
    const oiShortBase = num(row.openInterest?.short);
    const volume = num(row.quoteVolume);
    const taker = num(row.fees?.taker) ?? 0.0002;
    out.push({
      id: `velocity:${row.symbol}`,
      venue: "velocity",
      venueLabel: "Velocity",
      symbol: row.symbol,
      base: row.baseAsset || row.symbol.replace(/-PERP$/, ""),
      mark,
      referencePrice: oracle,
      referenceLabel: "Oracle",
      basisBps: basisBps(mark, oracle),
      fundingMode: "signed",
      hourlyLongPays,
      longBorrowHourly: null,
      shortBorrowHourly: null,
      hourlyLongPays24h,
      oiLongUsd: oiLongBase == null ? null : Math.abs(oiLongBase) * mark,
      oiShortUsd: oiShortBase == null ? null : Math.abs(oiShortBase) * mark,
      volume24hUsd: volume,
      takerFee: taker,
      maxLeverage,
      maintenanceMarginRatio: 0.5 / maxLeverage,
      longLiquidityUsd: volume,
      shortLiquidityUsd: volume,
      slippageFloorBps: 8,
      slippageCapBps: 150,
      assumption:
        "Velocity public stats include max leverage, mark, oracle, and a taker fee. They do not include maintenance margin. This desk assumes maintenance is half of initial margin at the published max leverage. Slippage uses 24h quote volume as a thin-book proxy, floored at 8 bps and capped at 150.",
    });
  }
  return out;
}

export interface JupiterMarketSpec {
  symbol: string;
  base: string;
  mint: string;
}

export const JUPITER_MARKETS: JupiterMarketSpec[] = [
  { symbol: "SOL-PERP", base: "SOL", mint: "So11111111111111111111111111111111111111112" },
  { symbol: "ETH-PERP", base: "ETH", mint: "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs" },
  { symbol: "BTC-PERP", base: "BTC", mint: "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh" },
];

interface CustodyRaw {
  mint?: string;
  guaranteedUsd?: string | number;
  globalShortSizes?: string | number;
}

export function parseJupiterMarket(input: {
  spec: JupiterMarketSpec;
  stats: unknown;
  pool: unknown;
  custody: CustodyRaw | null;
  spotReference: number | null;
}): DeskMarket | null {
  const stats = input.stats && typeof input.stats === "object" ? (input.stats as Record<string, unknown>) : null;
  const pool = input.pool && typeof input.pool === "object" ? (input.pool as Record<string, unknown>) : null;
  if (!stats || !pool) return null;
  const mark = num(stats.price);
  if (mark == null || !(mark > 0)) return null;
  const longBorrow = jupiterBorrowHourlyFraction(num(pool.longBorrowRatePercent) ?? NaN);
  const shortBorrow = jupiterBorrowHourlyFraction(num(pool.shortBorrowRatePercent) ?? NaN);
  const openFeePct = num(pool.openFeePercent);
  const takerFee = openFeePct == null ? 0.0006 : openFeePct / 100;
  const impactPct = num(pool.maxPriceImpactFeePercent);
  const capBps = impactPct == null ? 94 : Math.max(10, impactPct * 100);
  const longLiq = num(pool.longAvailableLiquidity);
  const shortLiq = num(pool.shortAvailableLiquidity);
  return {
    id: `jupiter-perps:${input.spec.symbol}`,
    venue: "jupiter-perps",
    venueLabel: "Jupiter Perps",
    symbol: input.spec.symbol,
    base: input.spec.base,
    mark,
    referencePrice: input.spotReference,
    referenceLabel: "Jupiter spot reference",
    basisBps: basisBps(mark, input.spotReference),
    fundingMode: "borrow",
    hourlyLongPays: null,
    longBorrowHourly: longBorrow,
    shortBorrowHourly: shortBorrow,
    hourlyLongPays24h: null,
    oiLongUsd: jupiterUsd(input.custody?.guaranteedUsd),
    oiShortUsd: jupiterUsd(input.custody?.globalShortSizes),
    volume24hUsd: num(stats.volume),
    takerFee,
    maxLeverage: 10,
    maintenanceMarginRatio: 0.05,
    longLiquidityUsd: longLiq,
    shortLiquidityUsd: shortLiq,
    slippageFloorBps: 2,
    slippageCapBps: capBps,
    assumption:
      "Jupiter's public perps API publishes one price, borrow rates, open fee, available liquidity, and a max price-impact percent. It does not publish a separate oracle, maintenance margin, or max leverage. Open interest uses JLP custody guaranteedUsd (longs) and globalShortSizes (shorts), both 6-decimal USD. This desk caps leverage at 10x and assumes 5% maintenance, because a higher leverage would be born liquidated under that assumption. Close fee is assumed equal to the published open fee. Borrow rates are treated as percent per hour.",
  };
}

export function parseJupPriceMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, number> = {};
  for (const [mint, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object" || !("usdPrice" in value)) continue;
    const price = num((value as { usdPrice: unknown }).usdPrice);
    if (price != null && price > 0) out[mint] = price;
  }
  return out;
}

export function parseCustodies(raw: unknown): CustodyRaw[] {
  if (!raw || typeof raw !== "object" || !("custodies" in raw)) return [];
  const custodies = (raw as { custodies: unknown }).custodies;
  if (!Array.isArray(custodies)) return [];
  return custodies.filter((item) => item && typeof item === "object") as CustodyRaw[];
}

interface CandleRaw {
  ts?: number;
  fillClose?: number;
  oracleClose?: number;
}

interface FundingRaw {
  ts?: number;
  fundingRate?: string | number;
  oraclePriceTwap?: string | number;
}

export function joinVelocityHistory(candlesRaw: unknown, fundingRaw: unknown): HistoryBar[] {
  const candles = Array.isArray((candlesRaw as { records?: unknown })?.records)
    ? ((candlesRaw as { records: CandleRaw[] }).records)
    : [];
  const funding = Array.isArray((fundingRaw as { records?: unknown })?.records)
    ? ((fundingRaw as { records: FundingRaw[] }).records)
    : [];
  const fundingByHour = new Map<number, number>();
  for (const row of funding) {
    if (row.ts == null) continue;
    const quote = num(row.fundingRate);
    const twap = num(row.oraclePriceTwap);
    if (quote == null || twap == null) continue;
    const fraction = velocityHistoricalLongPays(quote, twap);
    if (fraction == null) continue;
    fundingByHour.set(Math.floor(row.ts / 3600) * 3600, fraction);
  }
  const byHour = new Map<number, HistoryBar>();
  for (const row of candles) {
    if (row.ts == null || !(row.fillClose != null && row.fillClose > 0)) continue;
    const hour = Math.floor(row.ts / 3600) * 3600;
    const fundingLongPays = fundingByHour.get(hour);
    if (fundingLongPays == null) continue;
    byHour.set(hour, {
      ts: hour,
      close: row.fillClose,
      oracle: row.oracleClose != null && row.oracleClose > 0 ? row.oracleClose : null,
      fundingLongPays,
    });
  }
  return [...byHour.values()].sort((a, b) => a.ts - b.ts);
}

export function sortMarkets(markets: DeskMarket[]): DeskMarket[] {
  const rankVenue = (venue: DeskMarket["venue"]) => (venue === "jupiter-perps" ? 0 : 1);
  const rankSymbol = (symbol: string) => {
    const order = ["SOL-PERP", "BTC-PERP", "ETH-PERP"];
    const index = order.indexOf(symbol);
    return index === -1 ? 50 : index;
  };
  return [...markets].sort((a, b) => {
    const byVenue = rankVenue(a.venue) - rankVenue(b.venue);
    if (byVenue !== 0) return byVenue;
    const bySymbol = rankSymbol(a.symbol) - rankSymbol(b.symbol);
    if (bySymbol !== 0) return bySymbol;
    return a.symbol.localeCompare(b.symbol);
  });
}
