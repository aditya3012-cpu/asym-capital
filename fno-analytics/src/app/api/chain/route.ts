import { getChain } from "@/server/data";
import { bad, ok, q } from "../_util";

export async function GET(req: Request) {
  const symbol = q(req, "symbol");
  if (!symbol) return bad("symbol required");
  try {
    return ok(await getChain(symbol, q(req, "expiry")));
  } catch (e) {
    return bad(e instanceof Error ? e.message : "failed", 502);
  }
}
