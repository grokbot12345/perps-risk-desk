import { loadMarketsFallback, loadMarketsLive } from "@/lib/live";
import type { MarketsPayload } from "@/lib/types";

export const dynamic = "force-dynamic";

const TTL_MS = 20_000;
let cache: { at: number; body: MarketsPayload } | null = null;
let pending: Promise<MarketsPayload> | null = null;

async function load(): Promise<MarketsPayload> {
  const now = Date.now();
  if (cache && now - cache.at < TTL_MS) return cache.body;
  if (!pending) {
    pending = loadMarketsLive()
      .then((body) => {
        cache = { at: Date.now(), body };
        return body;
      })
      .finally(() => {
        pending = null;
      });
  }
  try {
    return await pending;
  } catch (error) {
    if (cache) {
      return {
        ...cache.body,
        stale: true,
        errors: [...cache.body.errors, `Refresh failed: ${error instanceof Error ? error.message : "unknown"}`],
      };
    }
    return loadMarketsFallback();
  }
}

export async function GET(): Promise<Response> {
  try {
    const body = await load();
    return Response.json(body, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Market load failed";
    return Response.json({ error: message }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
