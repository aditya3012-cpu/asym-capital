import { getFiiDii } from "@/server/data";
import { ok } from "../_util";

export async function GET() {
  return ok(await getFiiDii());
}
