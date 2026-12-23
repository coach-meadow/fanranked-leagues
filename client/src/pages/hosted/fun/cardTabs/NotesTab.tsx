/**
 * The player card's Notes tab: My Note and League Notes as before (../PlayerNotes.tsx), then
 * FanRanked Staff Notes, the staff dynasty board's note on him: the newest version under the board's own author, its
 * date and his rank that day, a link to the note in full on the board, and the earlier versions behind a button. The
 * staff notes come with the News tab's read (shared/news/playerFeed.ts StaffNotesBlock).
 */
import { useState } from "react";
import { Link } from "wouter";
import { HAS_PLAYER_PAGES } from "@/lib/sitePages";
import { FEED_EMPTY, type StaffNotesBlock, type StaffNoteVersion } from "@shared/news/playerFeed";
import { PlayerNotesPanel } from "../PlayerNotes";
import { CardTabSection, usePlayerNewsFeed } from "./newsParts";
import { StatTabBoundary } from "./statTabParts";

function Byline({ author, note }: { author: string; note: StaffNoteVersion }) {
  return (
    <div className="text-[12px] text-muted-foreground">
      <b className="text-foreground">{author}</b>{` · ${note.dateText}${note.rankText ? ` · ${note.rankText}` : ""}`}
    </div>
  );
}

function StaffNote({ block }: { block: StaffNotesBlock }) {
  const [open, setOpen] = useState(false);
  const [newest, ...earlier] = block.notes;
  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-border bg-[#FAFBFC] p-4" data-testid="card-staff-notes">
      <Byline author={block.author} note={newest} />
      <div className="text-[13.5px] leading-[1.55]">"{newest.excerpt}"</div>
      <div className="text-[12.5px] font-semibold">
        <Link href={block.url} className="text-foreground hover:underline">Read the full note</Link>
        {earlier.length > 0 && (
          <>
            {" · "}
            <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="font-semibold text-foreground hover:underline" data-testid="card-staff-notes-earlier">
              {open ? "Hide earlier notes" : `Show ${earlier.length} earlier ${earlier.length === 1 ? "note" : "notes"}`}
            </button>
          </>
        )}
      </div>
      {open && earlier.map((n) => (
        <div key={n.id} className="flex flex-col gap-1 border-t border-border pt-2.5">
          <Byline author={block.author} note={n} />
          <div className="text-[13px] leading-[1.55] text-muted-foreground">"{n.excerpt}"</div>
        </div>
      ))}
    </div>
  );
}

function StaffNotesSection({ playerId }: { playerId: string }) {
  const q = usePlayerNewsFeed(playerId);
  const block = q.data?.staffNotes ?? null;
  return (
    <CardTabSection title="Staff Notes" note="From the staff board">
      {q.isError ? <p className="text-[13px] text-muted-foreground">Staff notes did not load. <button type="button" onClick={() => q.refetch()} className="font-semibold text-primary">Try again</button></p>
        : !q.data ? <p className="text-[13px] text-muted-foreground">Loading staff notes</p>
        : block && block.notes.length ? <StaffNote block={block} />
        : <div className="rounded-xl border border-dashed border-[#C3C9D6] p-4 text-[13px] text-muted-foreground">{FEED_EMPTY.staff}</div>}
    </CardTabSection>
  );
}

/** The Notes tab's body. Each half sits in its own error boundary, so a crash in one never closes the card. */
export function NotesTab({ leagueId, playerId, commissioner }: { leagueId: string; playerId: string; commissioner: boolean }) {
  return (
    <div className="flex flex-col gap-6">
      <StatTabBoundary><PlayerNotesPanel leagueId={leagueId} playerId={playerId} commissioner={commissioner} /></StatTabBoundary>
      {HAS_PLAYER_PAGES && <StatTabBoundary><StaffNotesSection playerId={playerId} /></StatTabBoundary>}
    </div>
  );
}
