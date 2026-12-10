import { getChain } from "@/server/data";
import { expiryParam, handle, symbolParam } from "../_util";

export async function GET(req: Request) {
  return handle(() => getChain(symbolParam(req), expiryParam(req)));
}
