import { loadHistoryFallback, loadHistoryLive } from "@/lib/live";
import type { HistoryPayload } from "@/lib/types";

export const dynamic = "force-dynamic";

const TTL_MS = 5 * 60_000;
const cache = new Map<string, { at: number; body: HistoryPayload }>();

export async function GET(request: Request): Promise<Response> {
  const symbol = new URL(request.url).searchParams.get("symbol") ?? "SOL-PERP";
  const hit = cache.get(symbol);
  if (hit && Date.now() - hit.at < TTL_MS) {
    return Response.json(hit.body, { headers: { "cache-control": "no-store" } });
  }
  try {
    const body = await loadHistoryLive(symbol);
    cache.set(symbol, { at: Date.now(), body });
    return Response.json(body, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (hit) {
      return Response.json(
        {
          ...hit.body,
          stale: true,
          errors: [`Refresh failed: ${error instanceof Error ? error.message : "unknown"}`],
        },
        { headers: { "cache-control": "no-store" } },
      );
    }
    try {
      const fallback = await loadHistoryFallback(symbol);
      return Response.json(fallback, { headers: { "cache-control": "no-store" } });
    } catch {
      const message = error instanceof Error ? error.message : "History load failed";
      return Response.json({ error: message }, { status: 503, headers: { "cache-control": "no-store" } });
    }
  }
}
