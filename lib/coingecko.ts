/**
 * Server-only CoinGecko client. The API key is read from process.env on the server
 * and sent as a request header. It is never put in a URL, a log line, or a response.
 *
 * Only import this from server code (route handlers).
 *
 * COINGECKO_API_KEY   optional. Without it the public API is used (lower rate limits).
 * COINGECKO_API_PLAN  "pro" (default when a key is set) or "demo".
 */

export type CoinGeckoMode = "pro" | "demo" | "public";

export interface CoinGeckoConfig {
  mode: CoinGeckoMode;
  base: string;
  onchainBase: string;
  headers: Record<string, string>;
}

export function coinGeckoConfig(env: NodeJS.ProcessEnv = process.env): CoinGeckoConfig {
  const key = env.COINGECKO_API_KEY?.trim();
  const plan = env.COINGECKO_API_PLAN?.trim().toLowerCase();
  const common = { accept: "application/json", "user-agent": "perps-risk-desk/0.2" };
  if (key && plan !== "demo") {
    return {
      mode: "pro",
      base: "https://pro-api.coingecko.com/api/v3",
      onchainBase: "https://pro-api.coingecko.com/api/v3/onchain",
      headers: { ...common, "x-cg-pro-api-key": key },
    };
  }
  if (key) {
    return {
      mode: "demo",
      base: "https://api.coingecko.com/api/v3",
      onchainBase: "https://api.coingecko.com/api/v3/onchain",
      headers: { ...common, "x-cg-demo-api-key": key },
    };
  }
  // No key: public CoinGecko for market data, GeckoTerminal's public API for on-chain data
  // (same response shape as CoinGecko's /onchain endpoints).
  return {
    mode: "public",
    base: "https://api.coingecko.com/api/v3",
    onchainBase: "https://api.geckoterminal.com/api/v2",
    headers: common,
  };
}

export class CoinGeckoError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
  }
}

/** GET a CoinGecko path. Errors name the path and status only, never headers. */
export async function cgGet(config: CoinGeckoConfig, path: string, { onchain = false, timeoutMs = 9000 } = {}): Promise<unknown> {
  const url = `${onchain ? config.onchainBase : config.base}${path}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { headers: config.headers, signal: controller.signal, cache: "no-store" });
    if (!response.ok) {
      throw new CoinGeckoError(`CoinGecko ${response.status} on ${path.split("?")[0]}`, response.status);
    }
    return (await response.json()) as unknown;
  } catch (error) {
    if (error instanceof CoinGeckoError) throw error;
    const reason = error instanceof Error && error.name === "AbortError" ? "timeout" : "network error";
    throw new CoinGeckoError(`CoinGecko ${reason} on ${path.split("?")[0]}`, null);
  } finally {
    clearTimeout(timer);
  }
}
