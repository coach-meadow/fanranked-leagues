/**
 * The open-league cards. MarketCard is one league on Join a League: its
 * format band, name, facts, when it drafts, how full it is and its buttons. OpenNow is the strip on My Leagues and the
 * landing: one column per kind of league (Best Ball Rooms, Run by FanRanked, Member Leagues) with the leagues nearest
 * to joining, each column linking to its section of Join a League. Both read GET /api/hosted/market rows.
 */
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { FormatBand } from "@/components/leagues/FormatBand";
import { FORMAT_BY_KEY, leagueFormatCard } from "@/lib/leagueFormats";
import { hostedFormatLabel } from "@shared/hosted/leagueType";
import { MARKET_PATH } from "@shared/hosted/marketSeo";
import { entriesClosed } from "@/pages/hosted/fun/poolEntries";
import {
  type MarketRow, type LeagueGroup, LEAGUE_GROUPS, cardFacts, fillOf, groupParam, hasOpening, joinHref, marketFormat, openNow, pageOf, promoLine, seatsText, whenLine,
} from "@/lib/marketLeague";

const navyText = "text-secondary dark:text-foreground";

/** The format's trading card band, or a navy one with the format's name for a format the cards do not know. */
const bandOf = (r: MarketRow) => leagueFormatCard(marketFormat(r), r.formatName) ?? { name: r.formatName ?? hostedFormatLabel(marketFormat(r)), accent: FORMAT_BY_KEY.playoff_draft.accent, tag: "" };
/** The band's right side: October for the one-October formats, else the season. */
const seasonOf = (r: MarketRow) => (bandOf(r).tag === "One October" ? `October ${r.seasonYear}` : String(r.seasonYear));
const noteOf = (r: MarketRow) => (r.note ?? "").trim() || r.blurb || "";

/** Join a League's ?type= link for one kind of league. */
export const groupHref = (g: LeagueGroup) => `${MARKET_PATH}?type=${groupParam(g)}`;

function FillBar({ r }: { r: MarketRow }) {
  const f = fillOf(r);
  if (f == null) return null;
  return <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true"><div className="h-full rounded-full bg-primary" style={{ width: `${Math.round(f * 100)}%` }} /></div>;
}

/** One league on Join a League. A room's page is where it is joined, so a room has the one View Room button. */
export function MarketCard({ r, now }: { r: MarketRow; now: Date }) {
  const when = whenLine(r, now);
  const note = noteOf(r);
  const promo = promoLine(r);
  const closed = entriesClosed(r.entries, now.getTime());
  const open = hasOpening(r, now.getTime());
  return (
    <div className="flex min-w-0 flex-col overflow-hidden rounded-[12px] border border-border bg-background" data-testid={`market-card-${r.id}`}>
      <FormatBand card={bandOf(r)} right={seasonOf(r)} />
      <div className="flex flex-1 flex-col gap-2 p-4">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Link href={pageOf(r)} className={`break-words font-display text-[26px] leading-[.95] hover:underline ${navyText}`} data-testid={`link-league-${r.id}`}>{r.name}</Link>
          {r.featured && <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-bold text-primary">Featured</span>}
        </div>
        <div className="text-pretty text-[13px] text-muted-foreground">{cardFacts(r)}</div>
        {when && <div className={`text-[13px] font-semibold ${when.soon ? "text-destructive" : ""}`}>{when.text}</div>}
        {note && <p className="text-pretty break-words text-[13px] leading-relaxed text-foreground/80">{note}</p>}
        {promo && <div className="rounded-md bg-primary/10 px-3 py-2 text-[13px] font-semibold text-primary">{promo}</div>}
        <div className="mt-auto flex flex-col gap-2.5 border-t border-border pt-3">
          <FillBar r={r} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] font-semibold tabular-nums">{closed ? "Entries closed" : seatsText(r)}</span>
            <div className="flex gap-2">
              {r.room ? (
                <Button asChild className="h-10 font-bold"><Link href={pageOf(r)} data-testid={`button-view-${r.id}`}>View Room</Link></Button>
              ) : (
                <>
                  <Button asChild variant="outline" className="h-10 font-bold"><Link href={pageOf(r)} data-testid={`button-view-${r.id}`}>View League</Link></Button>
                  {open && <Button asChild className="h-10 font-bold"><Link href={joinHref(r)} data-testid={`button-join-${r.id}`}>Join League</Link></Button>}
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function MiniCard({ r, now }: { r: MarketRow; now: Date }) {
  const when = whenLine(r, now);
  const band = bandOf(r);
  return (
    <Link href={pageOf(r)} className="block overflow-hidden rounded-lg border border-border bg-background hover:border-secondary/60" data-testid={`open-now-${r.id}`}>
      <FormatBand card={band} right={r.room?.express ? "Express" : seasonOf(r)} />
      <div className="flex flex-col gap-1.5 px-3 py-2.5">
        <div className={`break-words text-[15px] font-bold leading-snug ${navyText}`}>{r.name}</div>
        <div className="text-[12.5px] text-muted-foreground">{[seatsText(r), when?.text].filter(Boolean).join(" · ")}</div>
        <FillBar r={r} />
      </div>
    </Link>
  );
}

/**
 * Open Now: the leagues to join today, by kind. Draws nothing when nothing is open. `exclude` leaves out the member's
 * own leagues. On a phone the columns stack.
 */
export function OpenNow({ rows, now, exclude, title = "Open Now" }: { rows: MarketRow[]; now: Date; exclude?: Set<string>; title?: string }) {
  const groups = openNow(rows, now, exclude);
  const total = LEAGUE_GROUPS.reduce((n, g) => n + groups[g.key].count, 0);
  if (total === 0) return null;
  const shown = LEAGUE_GROUPS.filter((g) => groups[g.key].count > 0);
  return (
    <section className="overflow-hidden rounded-xl border-2 border-primary" data-testid="open-now">
      <div className="flex flex-wrap items-center justify-between gap-2 bg-primary/10 px-4 py-3">
        <h2 className={`font-display text-[28px] leading-none ${navyText}`}>{title}</h2>
        <Link href={MARKET_PATH} className="text-[14px] font-bold text-primary underline" data-testid="open-now-all">See All {total} Open {total === 1 ? "League" : "Leagues"}</Link>
      </div>
      <div className={`grid divide-y divide-border md:divide-x md:divide-y-0 ${shown.length === 3 ? "md:grid-cols-3" : shown.length === 2 ? "md:grid-cols-2" : ""}`}>
        {shown.map((g) => (
          <div key={g.key} className="flex min-w-0 flex-col gap-2.5 p-4" data-testid={`open-now-${g.key}`}>
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-[15px] font-extrabold">{g.label}</h3>
              <span className="text-[13px] font-semibold tabular-nums text-muted-foreground">{groups[g.key].count} open</span>
            </div>
            {groups[g.key].rows.map((r) => <MiniCard key={r.id} r={r} now={now} />)}
            <Link href={groupHref(g.key)} className="mt-auto text-[13.5px] font-bold text-primary underline" data-testid={`open-now-more-${g.key}`}>{g.more}</Link>
          </div>
        ))}
      </div>
    </section>
  );
}
