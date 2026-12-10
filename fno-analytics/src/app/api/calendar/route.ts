import { getExpiryCalendar } from "@/server/data";
import { handle } from "../_util";

export async function GET() {
  return handle(() => getExpiryCalendar());
}
