import { THRESHOLDS } from "./funding";
import {
  ASSETS,
  SOL_MINT,
  USDC_COIN_ID,
  VENUES,
  buildDexReference,
  buildRow,
  parseExchangeTickers,
  parseLatestCandle,
  parsePreciseFunding,
  parseSimplePrice,
  pickPerp,
  pickSolUsdcPools,
  summarizeAsset,
  type DexReference,
  type FundingPayload,
  type FundingRow,
  type VenueStatus,
} from "./fundingBuild";
import { cgGet, coinGeckoConfig, type CoinGeckoConfig } from "./coingecko";

function why(reason: unknown): string {
  return reason instanceof Error ? reason.message : "unknown error";
}

async function loadDex(config: CoinGeckoConfig, errors: string[], usdcUsd: Promise<number | null>): Promise<DexReference | null> {
  try {
    const poolsBody = await cgGet(config, `/networks/solana/tokens/${SOL_MINT}/pools`, { onchain: true });
    const pools = pickSolUsdcPools(poolsBody);
    if (pools.length === 0) {
      errors.push("Solana DEX: no SOL/USDC pool above $1M reserve in the response.");
      return null;
    }
    const candles = await Promise.allSettled(
      pools.map((pool) =>
        cgGet(config, `/networks/solana/pools/${pool.address}/ohlcv/minute?aggregate=1&limit=2&currency=token`, { onchain: true }),
      ),
    );
    const withCandles = pools.flatMap((pool, i) => {
      const result = candles[i];
      if (result.status !== "fulfilled") {
        errors.push(`Solana DEX pool ${pool.address.slice(0, 6)}…: ${why(result.reason)}`);
        return [];
      }
      const candle = parseLatestCandle(result.value);
      return candle ? [{ ...pool, closeUsdc: candle.close, candleTs: candle.ts }] : [];
    });
    return buildDexReference(withCandles, await usdcUsd);
  } catch (error) {
    errors.push(`Solana DEX: ${why(error)}`);
    return null;
  }
}

export async function loadFundingLive(nowMs = Date.now()): Promise<FundingPayload> {
  const config = coinGeckoConfig();
  const errors: string[] = [];
  const ids = [...ASSETS.map((a) => a.coinId), USDC_COIN_ID].join(",");
  const spotPromise = cgGet(config, `/simple/price?ids=${ids}&vs_currencies=usd&include_last_updated_at=true&precision=full`).then(
    (v) => ({ ok: true as const, v }),
    (e: unknown) => ({ ok: false as const, e }),
  );
  const usdcUsd = spotPromise.then((r) => (r.ok ? (parseSimplePrice(r.v)[USDC_COIN_ID]?.usd ?? null) : null));
  const [spotResult, preciseResult, dex, ...venueResults] = await Promise.all([
    spotPromise,
    cgGet(config, `/derivatives`).then(
      (v) => ({ ok: true as const, v }),
      (e: unknown) => ({ ok: false as const, e }),
    ),
    loadDex(config, errors, usdcUsd),
    ...VENUES.map((venue) =>
      cgGet(config, `/derivatives/exchanges/${venue.id}?include_tickers=unexpired`).then(
        (v) => ({ ok: true as const, v }),
        (e: unknown) => ({ ok: false as const, e }),
      ),
    ),
  ]);

  const spot = spotResult.ok ? parseSimplePrice(spotResult.v) : {};
  if (!spotResult.ok) errors.push(`Spot: ${why(spotResult.e)}`);
  const precise = preciseResult.ok ? parsePreciseFunding(preciseResult.v) : new Map();
  const nowSec = Math.floor(nowMs / 1000);

  const venues: VenueStatus[] = [];
  const rowsByAsset = new Map<string, FundingRow[]>(ASSETS.map((a) => [a.asset, []]));
  VENUES.forEach((venue, i) => {
    const result = venueResults[i];
    if (!result.ok) {
      const message = why(result.e);
      const notListed = message.includes(" 404 ");
      venues.push({
        id: venue.id,
        label: venue.label,
        solana: venue.solana,
        status: notListed ? "no-data" : "error",
        detail: notListed ? "Listed by CoinGecko, but its ticker endpoint returns no market data." : message,
        openInterestBtc: null,
      });
      if (!notListed) errors.push(`${venue.label}: ${message}`);
      return;
    }
    const parsed = parseExchangeTickers(result.v);
    if (!parsed) {
      venues.push({
        id: venue.id,
        label: venue.label,
        solana: venue.solana,
        status: "no-data",
        detail: "Listed by CoinGecko, but its ticker endpoint returns no market data.",
        openInterestBtc: null,
      });
      return;
    }
    let found = 0;
    for (const asset of ASSETS) {
      const ticker = pickPerp(parsed.tickers, asset);
      if (!ticker) continue;
      found += 1;
      rowsByAsset.get(asset.asset)?.push(buildRow(venue, asset, ticker, { nowSec, spot: spot[asset.coinId] ?? null, dex, precise }));
    }
    venues.push({
      id: venue.id,
      label: venue.label,
      solana: venue.solana,
      status: found ? "ok" : "no-data",
      detail: found ? `${parsed.tickers.length} unexpired tickers` : "No SOL, BTC or ETH perpetual found.",
      openInterestBtc: parsed.openInterestBtc,
    });
  });

  const assets = ASSETS.map((asset) => {
    const rows = (rowsByAsset.get(asset.asset) ?? []).sort((a, b) => (b.openInterestUsd ?? 0) - (a.openInterestUsd ?? 0));
    return summarizeAsset(asset, rows, spot[asset.coinId] ?? null, asset.asset === "SOL" ? dex : null);
  });

  if (assets.every((a) => a.rows.length === 0)) {
    throw new Error(errors[0] ?? "CoinGecko returned no derivatives tickers");
  }

  return {
    usdcUsd: spot[USDC_COIN_ID] ?? null,
    fetchedAt: new Date(nowMs).toISOString(),
    source: config.mode,
    stale: false,
    errors,
    venues,
    assets,
    dex,
    thresholds: THRESHOLDS,
  };
}

/** Seconds to cache. Pro/demo keys allow faster refresh than the shared public API. */
export function fundingCacheMs(): number {
  return coinGeckoConfig().mode === "public" ? 180_000 : 60_000;
}
