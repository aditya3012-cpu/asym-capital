// NSE website JSON client: browser-like headers, cookie bootstrap, retry, gentle rate limiting.
// NSE has no official retail API; these endpoints back nseindia.com. Expect occasional 401/403 —
// the client re-bootstraps cookies and retries, and callers fall back to cache/sample data.

const BASE = "https://www.nseindia.com";
const API = `${BASE}/api`;

const HEADERS: Record<string, string> = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
  Accept: "*/*",
  "Accept-Language": "en-US,en;q=0.9",
  "Accept-Encoding": "gzip, deflate, br",
  Referer: `${BASE}/option-chain`,
  Connection: "keep-alive",
};

// Session state shared across route bundles via globalThis.
const st = ((globalThis as unknown as { __fnoNse?: { cookie: string; cookieAt: number; lastRequestAt: number; lastError: string } }).__fnoNse ??= { cookie: "", cookieAt: 0, lastRequestAt: 0, lastError: "" });
const MIN_GAP_MS = 350;
const COOKIE_TTL = 4 * 60_000;

export function nseLastError() {
  return st.lastError;
}

async function throttle() {
  const wait = st.lastRequestAt + MIN_GAP_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  st.lastRequestAt = Date.now();
}

async function bootstrap(): Promise<void> {
  await throttle();
  const res = await fetch(`${BASE}/option-chain`, { headers: HEADERS, redirect: "follow", cache: "no-store", signal: AbortSignal.timeout(10_000) });
  const raw = res.headers.getSetCookie?.() ?? [];
  const parts = raw.map((c) => c.split(";")[0]).filter(Boolean);
  if (parts.length) st.cookie = parts.join("; ");
  st.cookieAt = Date.now();
  await res.arrayBuffer().catch(() => undefined);
}

export async function nseGet<T>(path: string, params?: Record<string, string>): Promise<T> {
  const url = new URL(path.startsWith("http") ? path : `${API}/${path}`);
  if (params) for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  let attempt = 0;
  let lastErr: unknown;
  while (attempt < 3) {
    attempt++;
    try {
      if (!st.cookie || Date.now() - st.cookieAt > COOKIE_TTL) await bootstrap();
      await throttle();
      const res = await fetch(url, {
        headers: { ...HEADERS, Cookie: st.cookie },
        cache: "no-store",
        signal: AbortSignal.timeout(12_000),
      });
      if (res.status === 401 || res.status === 403) {
        st.cookie = "";
        throw new Error(`NSE ${res.status} (session rejected)`);
      }
      if (!res.ok) throw new Error(`NSE ${res.status} for ${url.pathname}`);
      const text = await res.text();
      if (!text || text.trim().startsWith("<")) {
        st.cookie = "";
        throw new Error("NSE returned HTML instead of JSON (bot check)");
      }
      st.lastError = "";
      return JSON.parse(text) as T;
    } catch (e) {
      lastErr = e;
      st.lastError = e instanceof Error ? e.message : String(e);
      await new Promise((r) => setTimeout(r, 500 * attempt));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export async function nseGetText(url: string): Promise<string> {
  await throttle();
  const res = await fetch(url, { headers: HEADERS, cache: "no-store", signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`NSE ${res.status} for ${url}`);
  return res.text();
}
