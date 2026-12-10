import { cacheSize } from "@/server/cache";
import { providerInfo, refreshLots } from "@/server/data";
import { handle } from "../_util";

// Public liveness probe. Upstream error text stays in server logs: it can carry URLs or response bodies.
export async function GET() {
  return handle(async () => {
    const lots = await refreshLots();
    const info = providerInfo();
    return {
      nseReachable: lots.source === "live" || !info.lastError,
      degraded: Boolean(info.lastError),
      cacheKeys: cacheSize(),
      provider: info.provider,
      lotsSource: lots.source,
    };
  });
}
