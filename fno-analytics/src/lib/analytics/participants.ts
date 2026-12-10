/**
 * Participant-wise open interest from NSE Clearing's daily `fao_participant_oi_DDMMYYYY.csv`
 * (contracts, end of day). Rows: Client, DII, FII, Pro and TOTAL.
 */
export type Participant = "Client" | "DII" | "FII" | "Pro";
export const PARTICIPANTS: Participant[] = ["FII", "Pro", "Client", "DII"];

export interface ParticipantRow {
  participant: Participant;
  futIdxLong: number;
  futIdxShort: number;
  futStkLong: number;
  futStkShort: number;
  optIdxCallLong: number;
  optIdxPutLong: number;
  optIdxCallShort: number;
  optIdxPutShort: number;
  optStkCallLong: number;
  optStkPutLong: number;
  optStkCallShort: number;
  optStkPutShort: number;
}

export interface ParticipantDay {
  /** Trading date, DD-Mon-YYYY. */
  date: string;
  rows: ParticipantRow[];
}

const COLUMNS: [keyof Omit<ParticipantRow, "participant">, RegExp][] = [
  ["futIdxLong", /^futureindexlong$/],
  ["futIdxShort", /^futureindexshort$/],
  ["futStkLong", /^futurestocklong$/],
  ["futStkShort", /^futurestockshort$/],
  ["optIdxCallLong", /^optionindexcalllong$/],
  ["optIdxPutLong", /^optionindexputlong$/],
  ["optIdxCallShort", /^optionindexcallshort$/],
  ["optIdxPutShort", /^optionindexputshort$/],
  ["optStkCallLong", /^optionstockcalllong$/],
  ["optStkPutLong", /^optionstockputlong$/],
  ["optStkCallShort", /^optionstockcallshort$/],
  ["optStkPutShort", /^optionstockputshort$/],
];

const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");

function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = "", q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if (ch === "," && !q) { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

/** Parse the CSV. Headers are matched by name (NSE's file has stray tabs and spacing), not position. */
export function parseParticipantCsv(text: string, date: string): ParticipantDay {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const hi = lines.findIndex((l) => /client\s*type/i.test(l));
  if (hi < 0) throw new Error("participant OI: header not found");
  const header = splitCsv(lines[hi]).map(norm);
  const idx = COLUMNS.map(([, re]) => header.findIndex((h) => re.test(h)));
  if (idx.some((i) => i < 0)) throw new Error("participant OI: missing columns");
  const rows: ParticipantRow[] = [];
  for (const line of lines.slice(hi + 1)) {
    const cols = splitCsv(line);
    const who = cols[0]?.toUpperCase();
    const participant = who === "CLIENT" ? "Client" : who === "DII" ? "DII" : who === "FII" ? "FII" : who === "PRO" ? "Pro" : undefined;
    if (!participant) continue;
    const row = { participant } as ParticipantRow;
    COLUMNS.forEach(([k], j) => { row[k] = Number(String(cols[idx[j]] ?? "").replace(/,/g, "")) || 0; });
    rows.push(row);
  }
  if (rows.length < 4) throw new Error("participant OI: expected four participant rows");
  return { date, rows };
}

export interface ParticipantView {
  participant: Participant;
  /** Index futures: net contracts and long share of gross (%). */
  futIdxNet: number;
  futIdxLongPct: number;
  futStkNet: number;
  /** Index options net contracts (long − short) by side. */
  idxCallNet: number;
  idxPutNet: number;
  /**
   * Directional stance in index options, in contracts: calls bought and puts written count as
   * bullish (+), calls written and puts bought as bearish (−). A rough sign, not a delta.
   */
  idxOptionStance: number;
  /** Day-over-day change in index futures net, when the previous day is available. */
  futIdxNetChange: number | null;
  idxOptionStanceChange: number | null;
}

function view(r: ParticipantRow): Omit<ParticipantView, "futIdxNetChange" | "idxOptionStanceChange"> {
  const gross = r.futIdxLong + r.futIdxShort;
  const idxCallNet = r.optIdxCallLong - r.optIdxCallShort;
  const idxPutNet = r.optIdxPutLong - r.optIdxPutShort;
  return {
    participant: r.participant,
    futIdxNet: r.futIdxLong - r.futIdxShort,
    futIdxLongPct: gross > 0 ? (r.futIdxLong / gross) * 100 : NaN,
    futStkNet: r.futStkLong - r.futStkShort,
    idxCallNet,
    idxPutNet,
    idxOptionStance: idxCallNet - idxPutNet,
  };
}

export function participantViews(today: ParticipantDay, prev?: ParticipantDay): ParticipantView[] {
  return PARTICIPANTS.map((p) => {
    const r = today.rows.find((x) => x.participant === p);
    if (!r) return undefined;
    const v = view(r);
    const pr = prev?.rows.find((x) => x.participant === p);
    const pv = pr ? view(pr) : undefined;
    return { ...v, futIdxNetChange: pv ? v.futIdxNet - pv.futIdxNet : null, idxOptionStanceChange: pv ? v.idxOptionStance - pv.idxOptionStance : null };
  }).filter((v): v is ParticipantView => !!v);
}

/** Last `n` weekdays (IST calendar) up to and including `now`, newest first, as {ddmmyyyy, label}. */
export function recentTradingDates(now: Date, n: number): { file: string; label: string }[] {
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const ist = new Date(now.getTime() + 330 * 60_000);
  const out: { file: string; label: string }[] = [];
  for (let i = 0; out.length < n && i < n * 3; i++) {
    const d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - i));
    const wd = d.getUTCDay();
    if (wd === 0 || wd === 6) continue;
    const dd = String(d.getUTCDate()).padStart(2, "0"), mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    out.push({ file: `${dd}${mm}${d.getUTCFullYear()}`, label: `${dd}-${MON[d.getUTCMonth()]}-${d.getUTCFullYear()}` });
  }
  return out;
}
