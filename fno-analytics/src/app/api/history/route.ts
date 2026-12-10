import { getHistory } from "@/server/data";
import { handle, symbolParam } from "../_util";

export async function GET(req: Request) {
  return handle(() => getHistory(symbolParam(req)));
}
