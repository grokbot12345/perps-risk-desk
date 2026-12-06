import { fundingCacheMs, loadFundingLive } from "@/lib/fundingLive";
import type { FundingPayload } from "@/lib/fundingBuild";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

let cache: { at: number; body: FundingPayload } | null = null;
let pending: Promise<FundingPayload> | null = null;

async function load(): Promise<FundingPayload> {
  const now = Date.now();
  if (cache && now - cache.at < fundingCacheMs()) return cache.body;
  if (!pending) {
    pending = loadFundingLive()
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
    throw error;
  }
}

export async function GET(): Promise<Response> {
  try {
    const body = await load();
    return Response.json(body, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Funding load failed";
    return Response.json({ error: message }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
