import { NextResponse } from "next/server";
import { SYMBOL_RE } from "@/lib/constants";
import { isValidExpiry } from "@/lib/pricing/black76";

const NO_STORE = { "Cache-Control": "no-store" };

export function ok<T>(data: T) {
  return NextResponse.json(data, { headers: NO_STORE });
}
export function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE });
}
export function q(req: Request, key: string): string | undefined {
  const v = new URL(req.url).searchParams.get(key);
  return v ?? undefined;
}

export class BadRequest extends Error {}

/** Required `symbol` query parameter, upper-cased and checked against NSE's symbol alphabet. */
export function symbolParam(req: Request): string {
  const raw = q(req, "symbol")?.trim().toUpperCase();
  if (!raw) throw new BadRequest("symbol required");
  if (!SYMBOL_RE.test(raw)) throw new BadRequest("invalid symbol");
  return raw;
}

/** Optional `expiry` query parameter in DD-Mon-YYYY (or ISO) form. */
export function expiryParam(req: Request): string | undefined {
  const raw = q(req, "expiry")?.trim();
  if (!raw) return undefined;
  if (raw.length > 16 || !isValidExpiry(raw)) throw new BadRequest("invalid expiry");
  return raw;
}

/** Run a handler, mapping bad input to 400 and anything else to 502 without leaking internals. */
export async function handle<T>(fn: () => Promise<T>) {
  try {
    return ok(await fn());
  } catch (e) {
    if (e instanceof BadRequest) return bad(e.message, 400);
    console.error("[api]", e);
    return bad("upstream data unavailable", 502);
  }
}
