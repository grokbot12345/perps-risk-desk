/**
 * Turns raw CoinGecko responses into the funding/basis monitor payload.
 * Pure: no network, no clock (callers pass `nowSec`), so it is unit tested.
 */
import {
  THRESHOLDS,
  annualizeFundingPct,
  aprResolutionPct,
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
  levelFor,
  weightedMean,
  type Flag,
} from "./funding";

export type SolanaTie = "native" | "ecosystem" | "none";

export interface VenueSpec {
  /** CoinGecko derivatives exchange id. */
  id: string;
  label: string;
  solana: SolanaTie;
  kind: string;
  /** Hours between funding payments. */
  intervalHours: number;
  /** "docs" = checked against the venue's own documentation; "default" = venue default, some contracts differ. */
  intervalBasis: "docs" | "default";
  intervalNote: string;
}

export const VENUES: VenueSpec[] = [
  {
    id: "pacifica",
    label: "Pacifica",
    solana: "native",
    kind: "Solana perp DEX",
    intervalHours: 1,
    intervalBasis: "docs",
    intervalNote: "docs.pacifica.fi: funding is paid every hour.",
  },
  {
    id: "phoenix",
    label: "Phoenix",
    solana: "native",
    kind: "Solana onchain order book",
    intervalHours: 1,
    intervalBasis: "docs",
    intervalNote: "docs.phoenix.trade: funding settles hourly (1/8 of the 8h rate each hour).",
  },
  {
    id: "drift_protocol",
    label: "Drift",
    solana: "native",
    kind: "Solana perp DEX",
    intervalHours: 1,
    intervalBasis: "default",
    intervalNote: "Drift v2 funds hourly; not re-checked here because CoinGecko returns no tickers for it.",
  },
  {
    id: "flash-trade",
    label: "Flash Trade",
    solana: "native",
    kind: "Solana pool-based perps",
    intervalHours: 1,
    intervalBasis: "default",
    intervalNote: "Listed by CoinGecko.",
  },
  {
    id: "backpack-futures",
    label: "Backpack",
    solana: "ecosystem",
    kind: "Solana-ecosystem exchange (custodial)",
    intervalHours: 1,
    intervalBasis: "docs",
    intervalNote: "Backpack docs: perps moved to hourly funding on 20 Aug 2025.",
  },
  {
    id: "hyperliquid",
    label: "Hyperliquid",
    solana: "none",
    kind: "Perp DEX (own L1)",
    intervalHours: 1,
    intervalBasis: "docs",
    intervalNote: "Hyperliquid docs: funding is paid every hour.",
  },
  {
    id: "binance_futures",
    label: "Binance",
    solana: "none",
    kind: "Centralized exchange",
    intervalHours: 8,
    intervalBasis: "default",
    intervalNote: "Venue default is 8h; Binance moves some contracts to 4h or 1h.",
  },
  {
    id: "bybit",
    label: "Bybit",
    solana: "none",
    kind: "Centralized exchange",
    intervalHours: 8,
    intervalBasis: "default",
    intervalNote: "Venue default is 8h; some contracts settle more often.",
  },
  {
    id: "okex_swap",
    label: "OKX",
    solana: "none",
    kind: "Centralized exchange",
    intervalHours: 8,
    intervalBasis: "default",
    intervalNote: "Venue default is 8h; some contracts settle more often.",
  },
];

export interface AssetSpec {
  asset: string;
  coinId: string;
}

/** CoinGecko id for USDC, used to convert the Solana DEX SOL/USDC price to USD. */
export const USDC_COIN_ID = "usd-coin";

export const ASSETS: AssetSpec[] = [
  { asset: "SOL", coinId: "solana" },
  { asset: "BTC", coinId: "bitcoin" },
  { asset: "ETH", coinId: "ethereum" },
];

export const SOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const QUOTES = new Set(["USDT", "USDC", "USD"]);

export interface RawTicker {
  symbol: string;
  base: string;
  target: string;
  coinId: string | null;
  contractType: string;
  last: number;
  index: number | null;
  indexBasisPct: number | null;
  fundingRatePct: number | null;
  openInterestUsd: number | null;
  lastUsd: number | null;
  lastTraded: number | null;
  expiredAt: number | null;
}

function num(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Parse `/derivatives/exchanges/{id}?include_tickers=unexpired`. */
export function parseExchangeTickers(body: unknown): { name: string; openInterestBtc: number | null; tickers: RawTicker[] } | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  if (!Array.isArray(record.tickers)) return null;
  const tickers: RawTicker[] = [];
  for (const item of record.tickers) {
    if (!item || typeof item !== "object") continue;
    const t = item as Record<string, unknown>;
    const last = num(t.last);
    if (last == null) continue;
    const converted = (t.converted_last ?? {}) as Record<string, unknown>;
    tickers.push({
      symbol: str(t.symbol),
      base: str(t.base).toUpperCase(),
      target: str(t.target).toUpperCase(),
      coinId: typeof t.coin_id === "string" ? t.coin_id : null,
      contractType: str(t.contract_type),
      last,
      index: num(t.index),
      indexBasisPct: num(t.index_basis_percentage),
      fundingRatePct: num(t.funding_rate),
      openInterestUsd: num(t.open_interest_usd),
      lastUsd: num(converted.usd),
      lastTraded: num(t.last_traded),
      expiredAt: num(t.expired_at),
    });
  }
  return { name: str(record.name), openInterestBtc: num(record.open_interest_btc), tickers };
}

/** Pick the perpetual with the most open interest for an asset on one venue. */
export function pickPerp(tickers: RawTicker[], asset: AssetSpec): RawTicker | null {
  const candidates = tickers.filter(
    (t) =>
      t.contractType === "perpetual" &&
      t.expiredAt == null &&
      (t.coinId === asset.coinId || t.base === asset.asset) &&
      t.base === asset.asset &&
      QUOTES.has(t.target),
  );
  if (candidates.length === 0) return null;
  return candidates.reduce((best, t) => ((t.openInterestUsd ?? 0) > (best.openInterestUsd ?? 0) ? t : best));
}

/** Unrounded funding from `/derivatives` (top tickers), keyed `${exchange_id}|${symbol}`. */
export function parsePreciseFunding(body: unknown): Map<string, { fundingRatePct: number; lastTraded: number | null }> {
  const map = new Map<string, { fundingRatePct: number; lastTraded: number | null }>();
  if (!Array.isArray(body)) return map;
  for (const item of body) {
    if (!item || typeof item !== "object") continue;
    const t = item as Record<string, unknown>;
    const exchange = str(t.exchange_id);
    const rate = num(t.funding_rate);
    if (!exchange || rate == null || t.contract_type !== "perpetual") continue;
    map.set(`${exchange}|${str(t.symbol)}`, { fundingRatePct: rate, lastTraded: num(t.last_traded_at) });
  }
  return map;
}

export interface SpotQuote {
  usd: number;
  updatedAt: number | null;
}

/** Parse `/simple/price?...&include_last_updated_at=true`. */
export function parseSimplePrice(body: unknown): Record<string, SpotQuote> {
  const out: Record<string, SpotQuote> = {};
  if (!body || typeof body !== "object") return out;
  for (const [id, value] of Object.entries(body as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const v = value as Record<string, unknown>;
    const usd = num(v.usd);
    if (usd == null || usd <= 0) continue;
    out[id] = { usd, updatedAt: num(v.last_updated_at) };
  }
  return out;
}

export interface DexPool {
  address: string;
  dex: string;
  name: string;
  reserveUsd: number;
}

/** From `/onchain/networks/solana/tokens/{SOL}/pools`: real SOL/USDC pools only, deepest first. */
export function pickSolUsdcPools(body: unknown, { minReserveUsd = 1_000_000, max = 3 } = {}): DexPool[] {
  if (!body || typeof body !== "object") return [];
  const data = (body as Record<string, unknown>).data;
  if (!Array.isArray(data)) return [];
  const pools: DexPool[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const p = item as Record<string, unknown>;
    const a = (p.attributes ?? {}) as Record<string, unknown>;
    const r = (p.relationships ?? {}) as Record<string, { data?: { id?: string } }>;
    const baseId = r.base_token?.data?.id ?? "";
    const quoteId = r.quote_token?.data?.id ?? "";
    // Match by mint address, not by name: scam pools reuse names like "SOL".
    if (baseId !== `solana_${SOL_MINT}` || quoteId !== `solana_${USDC_MINT}`) continue;
    const reserveUsd = num(a.reserve_in_usd);
    if (reserveUsd == null || reserveUsd < minReserveUsd) continue;
    pools.push({ address: str(a.address), dex: r.dex?.data?.id ?? "unknown", name: str(a.name), reserveUsd });
  }
  return pools.sort((x, y) => y.reserveUsd - x.reserveUsd).slice(0, max);
}

/** Latest candle from `/onchain/networks/solana/pools/{address}/ohlcv/minute`. Returns [ts, close]. */
export function parseLatestCandle(body: unknown): { ts: number; close: number } | null {
  if (!body || typeof body !== "object") return null;
  const data = (body as Record<string, unknown>).data as Record<string, unknown> | undefined;
  const attrs = (data?.attributes ?? {}) as Record<string, unknown>;
  const list = attrs.ohlcv_list;
  if (!Array.isArray(list) || list.length === 0) return null;
  let best: { ts: number; close: number } | null = null;
  for (const row of list) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const ts = num(row[0]);
    const close = num(row[4]);
    if (ts == null || close == null || close <= 0) continue;
    if (!best || ts > best.ts) best = { ts, close };
  }
  return best;
}

export interface DexReference {
  network: "solana";
  pair: "SOL/USDC";
  /** Median of each pool's own latest 1-minute close, USDC per SOL (onchain OHLCV, currency=token). */
  priceUsdc: number;
  /** CoinGecko USDC/USD used for the conversion; null means USDC was taken as $1.00. */
  usdcUsd: number | null;
  /** priceUsdc x usdcUsd (or x 1.00). */
  priceUsd: number;
  /** Oldest candle timestamp among the pools used, unix seconds. */
  asOf: number;
  pools: Array<DexPool & { closeUsdc: number; candleTs: number; usedInMedian: boolean }>;
}

/** Median of pool closes; drops a pool more than 2% from the first-pass median. */
export function buildDexReference(
  pools: Array<DexPool & { closeUsdc: number; candleTs: number }>,
  usdcUsd: number | null = null,
): DexReference | null {
  if (pools.length === 0) return null;
  const first = median(pools.map((p) => p.closeUsdc));
  if (first == null) return null;
  const marked = pools.map((p) => ({ ...p, usedInMedian: Math.abs((p.closeUsdc - first) / first) <= 0.02 }));
  const used = marked.filter((p) => p.usedInMedian);
  const priceUsdc = median(used.map((p) => p.closeUsdc));
  if (priceUsdc == null) return null;
  const rate = usdcUsd != null && usdcUsd > 0 ? usdcUsd : null;
  return {
    network: "solana",
    pair: "SOL/USDC",
    priceUsdc,
    usdcUsd: rate,
    priceUsd: priceUsdc * (rate ?? 1),
    asOf: Math.min(...used.map((p) => p.candleTs)),
    pools: marked,
  };
}

export interface FundingRow {
  venueId: string;
  venueLabel: string;
  venueKind: string;
  solana: SolanaTie;
  asset: string;
  symbol: string;
  quote: string;
  /** Last trade in the contract's quote currency. */
  last: number;
  /** CoinGecko's USD conversion of `last`. */
  lastUsd: number | null;
  index: number | null;
  /** (last - index) / index, %. Positive = perp rich to its index. */
  premiumPct: number | null;
  /** CoinGecko's own index_basis_percentage, sign flipped to match premiumPct. */
  cgPremiumPct: number | null;
  /** Percent per funding interval, as CoinGecko returns it. */
  fundingRatePct: number | null;
  fundingPrecision: "full" | "rounded";
  intervalHours: number;
  intervalBasis: "docs" | "default";
  intervalNote: string;
  fundingPctPerHour: number | null;
  fundingPctPer8h: number | null;
  /** Simple annualized, % per year. Positive = longs pay shorts. */
  fundingAprPct: number | null;
  /** What one printed rounding step is worth annualized, % per year. */
  aprStepPct: number | null;
  openInterestUsd: number | null;
  lastTraded: number | null;
  ageSec: number | null;
  stale: boolean;
  /** lastUsd vs CoinGecko aggregated spot, %. */
  spotBasisPct: number | null;
  spotGapSec: number | null;
  /** SOL only: lastUsd vs Solana DEX SOL/USDC reference, %. */
  dexBasisPct: number | null;
  dexGapSec: number | null;
  /** lastUsd vs the median lastUsd of fresh venues for the same asset, %. Same CoinGecko snapshot. */
  venueGapPct: number | null;
  flags: Flag[];
}

export interface AssetSummary {
  asset: string;
  coinId: string;
  spot: SpotQuote | null;
  rows: FundingRow[];
  /** Fresh venues only. */
  oiWeightedAprPct: number | null;
  totalOiUsd: number | null;
  solanaVenueOiUsd: number | null;
  fundingSpreadPp: number | null;
  spreadHigh: string | null;
  spreadLow: string | null;
  /** SOL only: Solana DEX vs CoinGecko aggregated spot, %. */
  dexVsSpotPct: number | null;
  dexVsSpotGapSec: number | null;
  flags: Flag[];
}

export interface VenueStatus {
  id: string;
  label: string;
  solana: SolanaTie;
  status: "ok" | "no-data" | "error";
  detail: string;
  openInterestBtc: number | null;
}

export function buildRow(
  venue: VenueSpec,
  asset: AssetSpec,
  ticker: RawTicker,
  context: {
    nowSec: number;
    spot: SpotQuote | null;
    dex: DexReference | null;
    precise?: Map<string, { fundingRatePct: number; lastTraded: number | null }>;
  },
): FundingRow {
  const precise = context.precise?.get(`${venue.id}|${ticker.symbol}`);
  const usePrecise = precise != null && precise.lastTraded != null && precise.lastTraded === ticker.lastTraded;
  const rate = usePrecise ? precise.fundingRatePct : ticker.fundingRatePct;
  const stepPct = rate == null ? null : usePrecise ? 10 ** -Math.max(printedDecimals(rate), 3) : 0.001;
  const ageSec = ticker.lastTraded == null ? null : Math.max(0, context.nowSec - ticker.lastTraded);
  const stale = ageSec == null || ageSec > THRESHOLDS.staleTickerSec;
  const premium = ticker.index == null ? null : premiumPct(ticker.last, ticker.index);
  const fundingApr = rate == null ? null : annualizeFundingPct(rate, venue.intervalHours);
  const spotBasis = gapPct(ticker.lastUsd, context.spot?.usd);
  const spotGap = gapSec(ticker.lastTraded, context.spot?.updatedAt);
  const isSol = asset.asset === "SOL";
  const dexBasis = isSol ? gapPct(ticker.lastUsd, context.dex?.priceUsd) : null;
  const dexGap = isSol ? gapSec(ticker.lastTraded, context.dex?.asOf) : null;
  const row: FundingRow = {
    venueId: venue.id,
    venueLabel: venue.label,
    venueKind: venue.kind,
    solana: venue.solana,
    asset: asset.asset,
    symbol: ticker.symbol,
    quote: ticker.target,
    last: ticker.last,
    lastUsd: ticker.lastUsd,
    index: ticker.index,
    premiumPct: premium,
    cgPremiumPct: premiumFromCoinGeckoBasis(ticker.indexBasisPct),
    fundingRatePct: rate,
    fundingPrecision: usePrecise ? "full" : "rounded",
    intervalHours: venue.intervalHours,
    intervalBasis: venue.intervalBasis,
    intervalNote: venue.intervalNote,
    fundingPctPerHour: rate == null ? null : fundingPctPerHour(rate, venue.intervalHours),
    fundingPctPer8h: rate == null ? null : fundingPctPer8h(rate, venue.intervalHours),
    fundingAprPct: fundingApr,
    aprStepPct: stepPct == null ? null : aprResolutionPct(stepPct, venue.intervalHours),
    openInterestUsd: ticker.openInterestUsd,
    lastTraded: ticker.lastTraded,
    ageSec,
    stale,
    spotBasisPct: spotBasis,
    spotGapSec: spotGap,
    dexBasisPct: dexBasis,
    dexGapSec: dexGap,
    venueGapPct: null,
    flags: [],
  };
  row.flags = rowFlags({
    premiumPct: premium,
    fundingAprPct: fundingApr,
    spotBasisPct: spotBasis,
    spotGapSec: spotGap,
    dexBasisPct: dexBasis,
    dexGapSec: dexGap,
    ageSec: stale ? (ageSec ?? Number.POSITIVE_INFINITY) : ageSec,
  });
  return row;
}

/** Sets venueGapPct on fresh rows and adds venue_gap flags. Mutates and returns the rows. */
export function applyVenueGaps(rows: FundingRow[], t = THRESHOLDS): FundingRow[] {
  const fresh = rows.filter((row) => !row.stale && row.lastUsd != null);
  if (fresh.length < 3) return rows;
  const mid = median(fresh.map((row) => row.lastUsd as number));
  const midTs = median(fresh.map((row) => row.lastTraded ?? Number.NaN));
  if (mid == null) return rows;
  for (const row of fresh) {
    row.venueGapPct = gapPct(row.lastUsd, mid);
    const skew = gapSec(row.lastTraded, midTs);
    if (row.venueGapPct == null || skew == null || skew > t.venueGapMaxSkewSec) continue;
    const level = levelFor(Math.abs(row.venueGapPct), t.venueGapWatchPct, t.venueGapAlertPct);
    if (level) {
      row.flags.push({
        level,
        code: "venue_gap",
        message: `Perp ${row.venueGapPct > 0 ? "+" : ""}${row.venueGapPct.toFixed(3)}% vs the median of ${fresh.length} venues.`,
      });
    }
  }
  return rows;
}

export function summarizeAsset(asset: AssetSpec, rows: FundingRow[], spot: SpotQuote | null, dex: DexReference | null): AssetSummary {
  applyVenueGaps(rows);
  const fresh = rows.filter((row) => !row.stale);
  const spread = fundingSpread(fresh);
  const flags: Flag[] = [];
  const spreadLevel = spreadFlag(spread?.spreadPp ?? null);
  if (spread && spreadLevel) {
    flags.push({
      level: spreadLevel,
      code: "funding_spread",
      message: `${asset.asset} funding spread ${spread.spreadPp.toFixed(1)} pp/yr: ${spread.high.venueLabel} ${spread.high.fundingAprPct?.toFixed(1)}% vs ${spread.low.venueLabel} ${spread.low.fundingAprPct?.toFixed(1)}%.`,
    });
  }
  let dexVsSpotPct: number | null = null;
  let dexVsSpotGapSec: number | null = null;
  if (asset.asset === "SOL" && dex && spot) {
    dexVsSpotPct = gapPct(dex.priceUsd, spot.usd);
    dexVsSpotGapSec = gapSec(dex.asOf, spot.updatedAt);
    if (dexVsSpotPct != null && dexVsSpotGapSec != null && dexVsSpotGapSec <= THRESHOLDS.maxCompareGapSec) {
      const level = levelFor(Math.abs(dexVsSpotPct), THRESHOLDS.dexVsSpotWatchPct, THRESHOLDS.dexVsSpotAlertPct);
      if (level) {
        flags.push({
          level,
          code: "dex_vs_spot",
          message: `Solana DEX SOL/USDC ${dexVsSpotPct > 0 ? "+" : ""}${dexVsSpotPct.toFixed(3)}% vs CoinGecko aggregated spot.`,
        });
      }
    }
  }
  const oiRows = fresh.filter((row) => row.openInterestUsd != null && row.openInterestUsd > 0);
  const totalOi = oiRows.reduce((sum, row) => sum + (row.openInterestUsd as number), 0);
  const solOi = oiRows.filter((row) => row.solana !== "none").reduce((sum, row) => sum + (row.openInterestUsd as number), 0);
  return {
    asset: asset.asset,
    coinId: asset.coinId,
    spot,
    rows,
    oiWeightedAprPct: weightedMean(fresh.map((row) => ({ value: row.fundingAprPct ?? Number.NaN, weight: row.openInterestUsd }))),
    totalOiUsd: oiRows.length ? totalOi : null,
    solanaVenueOiUsd: oiRows.length ? solOi : null,
    fundingSpreadPp: spread?.spreadPp ?? null,
    spreadHigh: spread?.high.venueLabel ?? null,
    spreadLow: spread?.low.venueLabel ?? null,
    dexVsSpotPct,
    dexVsSpotGapSec,
    flags,
  };
}

export interface FundingPayload {
  fetchedAt: string;
  /** CoinGecko USDC/USD, used to convert the Solana DEX reference. */
  usdcUsd: SpotQuote | null;
  source: "pro" | "demo" | "public";
  stale: boolean;
  errors: string[];
  venues: VenueStatus[];
  assets: AssetSummary[];
  dex: DexReference | null;
  thresholds: typeof THRESHOLDS;
}
