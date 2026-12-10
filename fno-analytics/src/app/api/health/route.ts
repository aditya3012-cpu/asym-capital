import { cacheSize } from "@/server/cache";
import { providerInfo, refreshLots } from "@/server/data";
import { ok } from "../_util";

export async function GET() {
  const lots = await refreshLots();
  const info = providerInfo();
  return ok({ nseReachable: lots.source === "live" || !info.lastError, lastError: info.lastError || undefined, cacheKeys: cacheSize(), provider: info.provider, lots });
}
