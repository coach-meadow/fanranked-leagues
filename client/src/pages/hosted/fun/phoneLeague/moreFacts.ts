/**
 * The one fact each row of the phone's "More About the League" list shows, as
 * words. Pure: every number arrives from the screen's own read, and a fact whose read has nothing to say is null.
 */
import { ordinal } from "@shared/hosted/ordinal";

export interface MoreFactReads {
  /** The viewer's place in the standings, once games count. */ place?: number | null;
  teams: number;
  claimed: number;
  /** Waiver money or claim place, as the standings print it: { label: "FAAB", text: "$100" }. */ waiver?: { label: string | null; text: string } | null;
  /** The next claims run, an ISO instant. */ nextRunAt?: string | null;
  onBlock?: number | null;
  /** The hottest free agent. */ hot?: string | null;
  injuries?: number | null;
  /** Teams whose place moved in the last week. */ moved?: number | null;
  power?: number | null;
  grade?: { rank: number | null; share: string | null } | null;
  /** Wins the schedule gave (or took), as the Schedule screen prints it: "+5.3". */ luck?: string | null;
  picks?: number | null;
  seasons?: number | null;
  capRoom?: string | null;
  dues?: { paid: number; owing: number } | null;
}

const count = (n: number | null | undefined, one: string, many: string) => (n ? `${n} ${n === 1 ? one : many}` : null);
/** "Sat", in Eastern time, the clock a hosted league's claims run on. */
const runDay = (iso: string) => new Date(iso).toLocaleDateString("en-US", { weekday: "short", timeZone: "America/New_York" });

export function moreFacts(r: MoreFactReads): Record<string, string | null> {
  const money = r.waiver && r.waiver.text !== "-" ? (r.waiver.text.startsWith("$") ? `${r.waiver.text} Left` : `${ordinal(Number(r.waiver.text))} Claim`) : null;
  return {
    standings: r.place ? `${ordinal(r.place)} of ${r.teams}` : null,
    trades: count(r.onBlock, "on the Block", "on the Block"),
    waivers: [money, r.nextRunAt ? `Runs ${runDay(r.nextRunAt)}` : null].filter(Boolean).join(", ") || null,
    hot: r.hot ?? null,
    news: count(r.injuries, "to the IL", "to the IL"),
    activity: count(r.moved, "Team Moved", "Teams Moved"),
    power: r.power ? ordinal(r.power) : null,
    grades: [r.grade?.share, r.grade?.rank ? ordinal(r.grade.rank) : null].filter(Boolean).join(", ") || null,
    schedule: r.luck ? `${r.luck.replace(/^\+/, "")} Wins of Luck` : null,
    picks: count(r.picks, "Pick", "Picks"),
    history: count(r.seasons, "Season", "Seasons"),
    cap: r.capRoom ? `${r.capRoom} Room` : null,
    dues: r.dues && r.dues.owing > 0 ? `${r.dues.paid} of ${r.dues.owing} Paid` : null,
    members: `${r.claimed} of ${r.teams} Claimed`,
  };
}
