import { readFile } from "node:fs/promises";
import path from "node:path";
import { getJson } from "./http";
import {
  JUPITER_MARKETS,
  joinVelocityHistory,
  parseCustodies,
  parseJupPriceMap,
  parseJupiterMarket,
  parseVelocityMarkets,
  sortMarkets,
} from "./parse";
import type { DeskMarket, HistoryPayload, MarketsPayload } from "./types";

const VELOCITY = "https://data.velocity.exchange";
const JUPITER = "https://perps-api.jup.ag/v1";
const JUP_PRICE = "https://lite-api.jup.ag/price/v3";

const HISTORY_SYMBOLS = new Set(["SOL-PERP", "BTC-PERP", "ETH-PERP", "HYPE-PERP", "ZEC-PERP"]);

function fallbackPath(name: string): string {
  return path.join(process.cwd(), "data", "fallback", name);
}

async function readJson(name: string): Promise<unknown> {
  const text = await readFile(fallbackPath(name), "utf8");
  return JSON.parse(text) as unknown;
}

export async function loadMarketsLive(): Promise<MarketsPayload> {
  const errors: string[] = [];
  const mints = JUPITER_MARKETS.map((market) => market.mint).join(",");
  const [velocityResult, jlpResult, priceResult, ...perMarket] = await Promise.allSettled([
    getJson(`${VELOCITY}/stats/markets`),
    getJson(`${JUPITER}/jlp-info`),
    getJson(`${JUP_PRICE}?ids=${mints}`),
    ...JUPITER_MARKETS.flatMap((market) => [
      getJson(`${JUPITER}/market-stats?mint=${market.mint}`),
      getJson(`${JUPITER}/pool-info?mint=${market.mint}`),
    ]),
  ]);

  let velocityMarkets = [] as ReturnType<typeof parseVelocityMarkets>;
  if (velocityResult.status === "fulfilled") {
    velocityMarkets = parseVelocityMarkets(velocityResult.value);
    if (velocityMarkets.length === 0) errors.push("Velocity responded but no active perp markets parsed.");
  } else {
    errors.push(`Velocity stats failed: ${errorText(velocityResult.reason)}`);
  }

  const prices = priceResult.status === "fulfilled" ? parseJupPriceMap(priceResult.value) : {};
  if (priceResult.status === "rejected") {
    errors.push(`Jupiter spot reference failed: ${errorText(priceResult.reason)}`);
  }
  const custodies = jlpResult.status === "fulfilled" ? parseCustodies(jlpResult.value) : [];
  if (jlpResult.status === "rejected") {
    errors.push(`Jupiter JLP info failed: ${errorText(jlpResult.reason)}`);
  }

  const jupiterMarkets: DeskMarket[] = [];
  JUPITER_MARKETS.forEach((spec, index) => {
    const statsResult = perMarket[index * 2];
    const poolResult = perMarket[index * 2 + 1];
    if (!statsResult || !poolResult || statsResult.status === "rejected" || poolResult.status === "rejected") {
      errors.push(
        `Jupiter ${spec.base} failed: ${errorText(
          statsResult?.status === "rejected" ? statsResult.reason : poolResult?.status === "rejected" ? poolResult.reason : "missing",
        )}`,
      );
      return;
    }
    const custody = custodies.find((item) => item.mint === spec.mint) ?? null;
    const parsed = parseJupiterMarket({
      spec,
      stats: statsResult.value,
      pool: poolResult.value,
      custody,
      spotReference: prices[spec.mint] ?? null,
    });
    if (parsed) jupiterMarkets.push(parsed);
    else errors.push(`Jupiter ${spec.base} payload did not parse.`);
  });

  const markets = sortMarkets([...jupiterMarkets, ...velocityMarkets]);
  if (markets.length === 0) {
    throw new Error(errors.join(" ") || "No markets.");
  }
  return {
    fetchedAt: new Date().toISOString(),
    stale: false,
    fromFallback: false,
    errors,
    markets,
  };
}

export async function loadMarketsFallback(): Promise<MarketsPayload> {
  const [velocity, jlp, prices, solStats, solPool, ethStats, ethPool, btcStats, btcPool] = await Promise.all([
    readJson("velocity-markets.json"),
    readJson("jlp-info.json"),
    readJson("jup-prices.json"),
    readJson("jup-sol-stats.json"),
    readJson("jup-sol-pool.json"),
    readJson("jup-eth-stats.json"),
    readJson("jup-eth-pool.json"),
    readJson("jup-btc-stats.json"),
    readJson("jup-btc-pool.json"),
  ]);
  const priceMap = parseJupPriceMap(prices);
  const custodies = parseCustodies(jlp);
  const specs = [
    { spec: JUPITER_MARKETS[0]!, stats: solStats, pool: solPool },
    { spec: JUPITER_MARKETS[1]!, stats: ethStats, pool: ethPool },
    { spec: JUPITER_MARKETS[2]!, stats: btcStats, pool: btcPool },
  ];
  const jupiter = specs
    .map(({ spec, stats, pool }) =>
      parseJupiterMarket({
        spec,
        stats,
        pool,
        custody: custodies.find((item) => item.mint === spec.mint) ?? null,
        spotReference: priceMap[spec.mint] ?? null,
      }),
    )
    .filter((market): market is NonNullable<typeof market> => market != null);
  const snapshotAt = await readSnapshotTime();
  return {
    fetchedAt: snapshotAt,
    stale: true,
    fromFallback: true,
    errors: ["Live endpoints failed. Showing the last verified snapshot committed with the repo."],
    markets: sortMarkets([...jupiter, ...parseVelocityMarkets(velocity)]),
  };
}

async function readSnapshotTime(): Promise<string> {
  try {
    const raw = await readJson("snapshot.json");
    if (raw && typeof raw === "object" && "fetchedAt" in raw && typeof (raw as { fetchedAt: unknown }).fetchedAt === "string") {
      return (raw as { fetchedAt: string }).fetchedAt;
    }
  } catch {
    /* missing snapshot clock */
  }
  return new Date(0).toISOString();
}

export async function loadHistoryLive(symbol: string): Promise<HistoryPayload> {
  if (!HISTORY_SYMBOLS.has(symbol)) {
    throw new Error(`Unsupported symbol ${symbol}`);
  }
  const [candles, funding, markets] = await Promise.all([
    getJson(`${VELOCITY}/market/${symbol}/candles/60?limit=1000`),
    getJson(`${VELOCITY}/market/${symbol}/fundingRates?limit=750`),
    getJson(`${VELOCITY}/stats/markets`),
  ]);
  const bars = joinVelocityHistory(candles, funding);
  if (bars.length < 24) throw new Error(`Only ${bars.length} joined bars for ${symbol}`);
  const taker = parseVelocityMarkets(markets).find((market) => market.symbol === symbol)?.takerFee ?? 0.0002;
  return {
    symbol,
    venue: "velocity",
    fetchedAt: new Date().toISOString(),
    stale: false,
    fromFallback: false,
    errors: [],
    takerFee: taker,
    note: "Hourly Velocity candles joined to hourly funding. fundingRate quote per base ÷ oracle TWAP. Public funding history here is about 31 days. Jupiter's verified perps endpoints do not publish a matching history, so the backtest does not pretend they do.",
    bars,
  };
}

export async function loadHistoryFallback(symbol: string): Promise<HistoryPayload> {
  const raw = (await readJson(`history-${symbol}.json`)) as HistoryPayload;
  return {
    ...raw,
    stale: true,
    fromFallback: true,
    errors: ["Live history failed. Showing the snapshot committed with the repo."],
  };
}

function errorText(reason: unknown): string {
  if (reason instanceof Error) return reason.message;
  return String(reason);
}
