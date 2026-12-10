import { getBanList } from "@/server/data";
import { handle } from "../_util";

export async function GET() {
  return handle(() => getBanList());
}
