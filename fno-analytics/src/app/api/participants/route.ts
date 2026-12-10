import { getParticipantOi } from "@/server/data";
import { handle } from "../_util";

export async function GET() {
  return handle(() => getParticipantOi());
}
