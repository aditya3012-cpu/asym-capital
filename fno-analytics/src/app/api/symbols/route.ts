import { DEFAULT_LOTS, INDEX_SYMBOLS } from "@/server/contracts";
import { handle } from "../_util";

export async function GET() {
  return handle(async () => ({
    indices: INDEX_SYMBOLS,
    stocks: Object.keys(DEFAULT_LOTS).filter((s) => !INDEX_SYMBOLS.includes(s)).sort(),
  }));
}
