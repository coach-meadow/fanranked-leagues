/**
 * A player's latest updates in the few lines a pop-up card has room for (the draft room's player card), and the words and
 * colors every news list prints an update with. The full timeline is PlayerNewsCard.tsx.
 */
import { useQuery } from "@tanstack/react-query";
import { playerKeys } from "@/hooks/queries/players";
import type { PlayerNewsItem, PlayerUpdateEntry } from "@shared/schema";

export interface PlayerNewsResponse {
  items: PlayerNewsItem[];
  /** The timeline. Missing only while a server from before it is still answering; the card then prints `items`. */
  entries?: PlayerUpdateEntry[];
  generatedAt: string;
}

const LIMIT = 12;
export const TONE_DOT: Record<string, string> = {
  good: "bg-primary",
  bad: "bg-destructive",
  neutral: "bg-muted-foreground/50",
};

export const KIND_LABEL: Record<string, string> = {
  il_placement: "IL",
  il_activation: "IL",
  il_transfer: "IL",
  trade: "Trade",
  recall: "Roster",
  optioned: "Roster",
  selected: "Roster",
  claimed: "Roster",
  released: "Roster",
  dfa: "Roster",
  signed: "Signing",
  free_agent: "Roster",
  outrighted: "Roster",
  suspended: "Discipline",
  retired: "Roster",
  rule5: "Rule 5",
  probable_start: "Start",
  game_line: "Game",
};

/** "2026-09-11" -> "Sep 11". Parsed as UTC noon so no timezone rolls the day. Also the draft room's player card. */
export function shortDate(ymd: string): string {
  const d = new Date(`${ymd.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return ymd;
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(d);
}

/**
 * A news item's date in a short list: "Sep 11", with the year once it is not this year's ("Sep 17, 2025"). A pitcher
 * hurt twice in two seasons otherwise reads out of order: "Jun 17, placed on the 60-day IL" over "Sep 17, activated"
 * looks like he is back, when the activation was the year before (Cole Ragans in the DraftMachine panel, Nov 23 2026).
 */
export function newsDate(ymd: string, thisYear: number): string {
  const year = Number(ymd.slice(0, 4));
  return !Number.isInteger(year) || year === thisYear ? shortDate(ymd) : `${shortDate(ymd)}, ${year}`;
}

/** The player's latest updates (newest first); shared by the card and the draft rooms' short list (PlayerNewsBrief). */
export function usePlayerNews(playerId: string | undefined) {
  return useQuery<PlayerNewsResponse>({
    queryKey: playerKeys.news(playerId, LIMIT),
    staleTime: 5 * 60 * 1000,
    enabled: !!playerId,
  });
}

/** Where an update was read from (player_news.source), as a reader would name it. */
export const NEWS_SOURCE_LABEL: Record<string, string> = {
  mlb_transactions: "MLB Transactions",
  mlb_schedule: "MLB Schedule",
  mlb_boxscore: "MLB Box Score",
};

/**
 * A player's newest updates as a short list, for a card that has no room for the whole feed (the draft rooms' player
 * cards): the date and kind over the headline, the headline linked where the update has a page. `source` names where
 * each update came from on its own line; without it one line under the list credits the feed. An update from another year says its year (newsDate).
 */
export function PlayerNewsBrief({ playerId, count, source = false, thisYear = new Date().getFullYear() }: {
  playerId: string; count: number; source?: boolean;
  /** The year whose dates print without one: today's, unless a test pins it. */
  thisYear?: number;
}) {
  const { data, isLoading, isError } = usePlayerNews(playerId);
  const items = (data?.items ?? []).slice(0, count);
  return (
    <>
      {isLoading ? <p className="text-[13px] text-muted-foreground">Loading his news.</p>
        : isError ? <p className="text-[13px] text-muted-foreground">His news is unavailable right now.</p>
        : items.length === 0 ? <p className="text-[13px] text-muted-foreground" data-testid="card-news-empty">No roster moves, IL news or notable game lines recently.</p>
        : (
          <ul className="divide-y divide-border/70">
            {items.map((it) => (
              <li key={it.id} className="py-2 first:pt-0 last:pb-0" data-testid="card-news-item">
                <div className="text-[11.5px] text-muted-foreground">{newsDate(it.eventDate, thisYear)} · {KIND_LABEL[it.kind] ?? "Update"}{source && NEWS_SOURCE_LABEL[it.source] ? ` · ${NEWS_SOURCE_LABEL[it.source]}` : ""}</div>
                <div className="text-[13px] font-semibold leading-snug">
                  {it.url ? <a href={it.url} target="_blank" rel="noopener noreferrer" className="hover:underline">{it.headline}</a> : it.headline}
                </div>
                {it.body && it.body !== it.headline && <div className="mt-0.5 text-[12.5px] leading-snug text-muted-foreground">{it.body}</div>}
              </li>
            ))}
          </ul>
        )}
      {!source && <p className="mt-2 text-[11px] text-muted-foreground/80">Built from MLB Stats API data.</p>}
    </>
  );
}
