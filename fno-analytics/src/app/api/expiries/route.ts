import { getExpiries } from "@/server/data";
import { bad, ok, q } from "../_util";

export async function GET(req: Request) {
  const symbol = q(req, "symbol");
  if (!symbol) return bad("symbol required");
  return ok(await getExpiries(symbol));
}
