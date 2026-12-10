import { DEFAULT_LOTS, INDEX_SYMBOLS } from "@/server/contracts";
import { ok } from "../_util";

export async function GET() {
  const stocks = Object.keys(DEFAULT_LOTS).filter((s) => !INDEX_SYMBOLS.includes(s)).sort();
  return ok({ indices: INDEX_SYMBOLS, stocks });
}
