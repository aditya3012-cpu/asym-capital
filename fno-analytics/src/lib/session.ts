// NSE equity-derivatives session in IST. Exchange holidays are not modelled here: on a trading
// holiday this reports "Open" during normal hours, so the data source badge remains the authority.
export type SessionState = "pre-open" | "open" | "closed";

const IST_OFFSET_MS = 5.5 * 3600_000;

export function istParts(now = new Date()) {
  const d = new Date(now.getTime() + IST_OFFSET_MS);
  return { day: d.getUTCDay(), minutes: d.getUTCHours() * 60 + d.getUTCMinutes(), hh: d.getUTCHours(), mm: d.getUTCMinutes(), ss: d.getUTCSeconds() };
}

export function marketSession(now = new Date()): { state: SessionState; label: string; minutesToChange: number | null } {
  const { day, minutes } = istParts(now);
  const OPEN = 9 * 60 + 15, PRE = 9 * 60, CLOSE = 15 * 60 + 30;
  if (day === 0 || day === 6) return { state: "closed", label: "Closed · weekend", minutesToChange: null };
  if (minutes >= PRE && minutes < OPEN) return { state: "pre-open", label: "Pre-open", minutesToChange: OPEN - minutes };
  if (minutes >= OPEN && minutes < CLOSE) return { state: "open", label: "Market open", minutesToChange: CLOSE - minutes };
  return { state: "closed", label: minutes < PRE ? "Opens 09:15" : "Closed", minutesToChange: minutes < PRE ? OPEN - minutes : null };
}

export function istClock(now = new Date()): string {
  const { hh, mm, ss } = istParts(now);
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")} IST`;
}
