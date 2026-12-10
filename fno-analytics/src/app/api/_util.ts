import { NextResponse } from "next/server";

export function ok<T>(data: T) {
  return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
}
export function bad(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });
}
export function q(req: Request, key: string): string | undefined {
  const v = new URL(req.url).searchParams.get(key);
  return v ?? undefined;
}
