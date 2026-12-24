/**
 * The Rivalry card's words: on a rival's team, the viewer's all-time
 * record against it, the playoffs, the last meeting and the trades the two have made together. server/hosted/rivalry.ts
 * reads the numbers; the website's rail card and the app's GET /leagues/:id/team/:franchiseId/rivalry print them from
 * here. Trades are a count and a date only, never won or lost. Pure.
 */
import { fmtRecord, fmtTenths } from "./numberFormats";
import type { WLT } from "./scheduleCompare";

/** What server/hosted/rivalry.ts answers, as much of it as the card reads. */
export interface RivalryData {
  record: {
    all: WLT; playoff: WLT; firstSeason: number | null;
    last: { season: number | null; week: number; mine: number; theirs: number; result: "W" | "L" | "T"; playoff: boolean; kind: "h2h_points" | "h2h_categories" } | null;
  } | null;
  trades: { count: number; lastAt: string | null } | null;
}

export interface RivalryCard {
  /** Beside the title: "2024 to 2026", or the one season they met; null before any meeting. */
  span: string | null;
  /** The big number, "7-4-1", and the line under it; null with no meeting. */
  record: string | null;
  recordNote: string | null;
  /** Playoffs (when they met there), Last Meeting, Trades Together (once the trade summary reads). */
  rows: { key: "playoffs" | "lastMeeting" | "trades"; label: string; value: string }[];
}

/**
 * The card for `name` (the team in view), or null when there is nothing to show: no meeting and no trade together.
 * `fmtDay` prints the last trade's date (the website's in the reader's own zone).
 */
export function rivalryCard(data: RivalryData | null | undefined, name: string, fmtDay: (iso: string) => string): RivalryCard | null {
  const r = data?.record ?? null;
  if (!r && !data?.trades?.count) return null;
  const last = r?.last ?? null;
  const score = (n: number) => (last?.kind === "h2h_points" ? fmtTenths(n) : String(n));
  const when = last ? [last.season, last.playoff ? "Playoffs" : `Week ${last.week}`].filter(Boolean).join(" ") : "";
  const span = r?.firstSeason && last?.season && r.firstSeason !== last.season ? `${r.firstSeason} to ${last.season}` : last?.season ? String(last.season) : null;
  const rows: RivalryCard["rows"] = [];
  if (r && (r.playoff.w || r.playoff.l || r.playoff.t)) rows.push({ key: "playoffs", label: "Playoffs", value: fmtRecord(r.playoff) });
  if (last) rows.push({ key: "lastMeeting", label: "Last Meeting", value: `${when}, ${last.result} ${score(last.mine)}-${score(last.theirs)}` });
  const t = data?.trades;
  if (t) rows.push({ key: "trades", label: "Trades Together", value: t.count ? `${t.count}${t.lastAt ? ` · last ${fmtDay(t.lastAt)}` : ""}` : "None yet" });
  return { span, record: r ? fmtRecord(r.all) : null, recordNote: r ? `Your all-time record against ${name}` : null, rows };
}

/** One finished meeting of this season from the viewer's side: "Week 6", 12 to 4, 2 tied. `kind` says what the numbers count. */
export interface SeasonMeeting { id: string; label: string; kind: "h2h_points" | "h2h_categories"; mine: number; theirs: number; tied: number }

interface MeetingRow { id: string; week: number; franchiseA: string; franchiseB: string | null; status: string; playoffRound?: number | null; result?: { kind?: string; wins?: number; losses?: number; ties?: number; a?: number; b?: number } | null }

/** The finished matchups between two teams this season, oldest first, read from `mine`'s side (a result is stored from team A's). */
export function seasonMeetings(matchups: readonly MeetingRow[], mine: string, theirs: string): SeasonMeeting[] {
  return matchups
    .filter((m) => m.status === "final" && ((m.franchiseA === mine && m.franchiseB === theirs) || (m.franchiseA === theirs && m.franchiseB === mine)))
    .sort((a, b) => a.week - b.week)
    .flatMap((m): SeasonMeeting[] => {
      const r = m.result;
      const cats = r?.kind === "h2h_categories";
      const a = Number(cats ? r?.wins : r?.a), b = Number(cats ? r?.losses : r?.b);
      if (!r || (!cats && r.kind !== "h2h_points") || !Number.isFinite(a) || !Number.isFinite(b)) return [];
      const swap = m.franchiseA !== mine;
      return [{ id: m.id, label: m.playoffRound ? `Week ${m.week}, Playoffs` : `Week ${m.week}`, kind: cats ? "h2h_categories" : "h2h_points", mine: swap ? b : a, theirs: swap ? a : b, tied: cats ? Number(r.ties ?? 0) || 0 : 0 }];
    });
}

/** A meeting's score as the card prints it: "12", or a points league's "412.5". */
export const meetingScore = (m: Pick<SeasonMeeting, "kind">, n: number): string => (m.kind === "h2h_points" ? fmtTenths(n) : String(n));
