import { siteName } from "../../../../../league-site/identity";
/**
 * A Best Ball 40 room's page. A room's
 * invite is its page: Join a League opens it, and it is where a visitor joins. Site header and footer; a navy band
 * with the room's name, its pitch and its numbers, and the join card hanging off the band; then the draft board (every
 * seat, filled or open) and three cards: how it scores, the draft and the key dates. JoinLeague builds the join card's
 * pieces (the seat, the button, the fine print) and the board's seats, so a room joins exactly like any other league.
 */
import type { ReactNode } from "react";
import { Header, Footer, LeaguesMenu } from "@/lib/siteFrame";
import { Avatar } from "./AppShell";
import { ROOM_PITCH, type RoomRuleCards } from "@shared/hosted/publicRooms";
import {
  KeyDatesCard, RuleCard, ScoreboardAside, ScoreboardBand, ScoreboardBody, ScoreboardGrid, ScoreboardStat as Stat, SCOREBOARD_CARD_HEAD, SCOREBOARD_META, SCOREBOARD_NOTE, SCOREBOARD_PITCH,
  SCOREBOARD_SECTION_HEAD, SCOREBOARD_STATS, SCOREBOARD_TITLE, type ScoreboardDate,
} from "@/components/leagues/Scoreboard";

export interface RoomFacts { name: string; express: boolean; closed: boolean; fillDeadline: string; rounds: number; cards: RoomRuleCards }
/** One seat on the draft board, in the room's seat order. */
export interface RoomSeat { id: string; name: string; initials: string; logoUrl: string | null; taken: boolean; mine: boolean }
/** One dated step a joiner walks through (invitePreview's InviteStep). */
export interface RoomStep { key: string; title: string; detail: string; at: string | null }

const fmtMonthDay = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
const monthOf = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
const dayOf = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { day: "numeric", timeZone: "UTC" });

export function RoomPage(p: {
  league: { name: string; seasonYear: number; number: number | null };
  room: RoomFacts;
  claimed: number; cap: number; full: boolean; mine: boolean;
  draftLine: string | null;
  seat: ReactNode; button: ReactNode; fine: string | null;
  steps: RoomStep[]; seats: RoomSeat[]; trust: ReactNode;
  dialog: ReactNode;
}) {
  const { league, room, claimed, cap } = p;
  const status = room.closed ? "Closed" : p.full ? "Full" : `${cap - claimed} Open`;
  const filling = !room.closed && !p.full;
  // Key dates: taking a seat (until you hold one), the fill deadline while the room fills, a dated draft, then the season.
  const dates: ScoreboardDate[] = [];
  for (const st of p.steps) {
    if (st.key === "seat") { if (!p.mine && filling) dates.push({ key: st.key, top: "Now", big: "Join", title: st.title, detail: st.detail, now: true }); continue; }
    if (st.key === "draft" && !st.at) { if (room.closed) dates.push({ key: st.key, top: "Room", big: "Closed", title: st.title, detail: st.detail }); continue; }
    if (st.key === "season" && filling) dates.push({ key: "fill", top: monthOf(room.fillDeadline), big: dayOf(room.fillDeadline), title: "Fill Deadline", detail: "A room that isn't full by now closes, and nothing is drafted." });
    if (st.at) dates.push({ key: st.key, top: monthOf(st.at), big: dayOf(st.at), title: st.title, detail: st.detail });
  }
  return (
    <div className="flex min-h-screen flex-col bg-card" data-testid="room-page">
      <Header />
      <LeaguesMenu />
      <main className="flex-1 pb-16">
        <ScoreboardGrid>
          <ScoreboardBand testId="room-hero">
            <div className="flex flex-wrap items-center gap-3">
              <span className={SCOREBOARD_META}>Best Ball Room · {league.seasonYear} Season · {room.express ? "Live Draft" : "Slow Draft"} · Run by {siteName()}</span>
            </div>
            {/* Best Ball rooms are not in the FanRanked Open, so the room page has no Open line. */}
            <h1 className={`mt-4 ${SCOREBOARD_TITLE}`}>{league.name}</h1>
            <p className={SCOREBOARD_PITCH}>{ROOM_PITCH}</p>
            <dl className={SCOREBOARD_STATS}>
              <Stat value={String(cap)} label="Teams" />
              <Stat value={String(room.rounds)} label="Rounds" />
              <Stat value="Weekly" label="Best Ball" />
              <Stat value="Free" label="To Play" accent />
            </dl>
          </ScoreboardBand>

          <ScoreboardAside testId="room-join">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className={SCOREBOARD_CARD_HEAD}>{p.mine ? "Your Team" : "Take a Seat"}</h2>
                <span className={`text-[13px] font-semibold ${filling ? "text-primary" : "text-muted-foreground"}`}>{status}</span>
              </div>
              <div className="mt-3.5 grid gap-1" style={{ gridTemplateColumns: `repeat(${Math.max(1, cap)}, minmax(0, 1fr))` }} aria-label={`${claimed} of ${cap} seats filled`} role="img">
                {Array.from({ length: cap }, (_, i) => <div key={i} className={`h-2 rounded-full ${i < claimed ? "bg-primary" : "bg-muted"}`} />)}
              </div>
              <div className="mt-5">{p.seat}</div>
              {p.button && <div className="mt-3">{p.button}{p.fine && <div className="mt-1.5 text-center text-[12px] text-muted-foreground">{p.fine}</div>}</div>}
              <div className={SCOREBOARD_NOTE}>
                {p.draftLine && !room.closed ? <><b className="text-foreground">{p.draftLine}.</b> </> : null}
                {room.closed ? `${siteName()} closed this room before its draft.` : filling ? <>Rooms not full by <b className="text-foreground">{fmtMonthDay(room.fillDeadline)}</b> close.</> : "Every seat is taken."}
              </div>
          </ScoreboardAside>

          <ScoreboardBody>
            <section data-testid="room-seats">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className={SCOREBOARD_SECTION_HEAD}>The Draft Board</h2>
                <span className="text-[13px] tabular-nums text-muted-foreground">{claimed} of {cap} seats filled</span>
              </div>
              <ol className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-6">
                {p.seats.map((s, i) => (
                  <li key={s.id} className={`flex min-h-[112px] flex-col items-center rounded-[10px] px-2 py-3 text-center ${s.taken ? `bg-background ${s.mine ? "border-2 border-primary" : "border border-border"}` : "border-[1.5px] border-dashed border-border"}`}>
                    <div className="text-[11px] font-semibold text-muted-foreground">Seat {i + 1}</div>
                    {s.taken ? <div className="mt-2"><Avatar text={s.initials} src={s.logoUrl} size={36} title={s.name} /></div> : <div className="mt-2 flex h-9 items-center justify-center text-muted-foreground" aria-hidden><PlusIcon /></div>}
                    <div className={`mt-2 text-[12px] leading-tight [overflow-wrap:anywhere] ${s.taken ? "font-semibold" : "text-muted-foreground"}`}>{s.taken ? s.name : "Open"}</div>
                    {s.mine && <div className="mt-0.5 text-[11px] font-bold text-primary">You</div>}
                  </li>
                ))}
              </ol>
            </section>

            <div className="mt-10 grid gap-4 lg:grid-cols-3">
              <RuleCard title="How It Scores" lines={room.cards.scoring} testId="room-rules" />
              <RuleCard title="The Draft" lines={room.cards.draft} />
              {dates.length > 0 && <KeyDatesCard title="Key Dates" dates={dates} testId="room-steps" />}
            </div>

            <div className="mx-auto mt-10 max-w-xl text-center [&>div]:justify-center">{p.trust}</div>
          </ScoreboardBody>
        </ScoreboardGrid>
      </main>
      <Footer />
      {p.dialog}
    </div>
  );
}

function PlusIcon() {
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>;
}
