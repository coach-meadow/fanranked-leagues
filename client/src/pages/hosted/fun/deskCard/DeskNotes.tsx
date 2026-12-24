/**
 * The desktop hosted card's Notes: the reader's own note and the league's on
 * the left, every FanRanked staff note with his rank that day on the right. The notes' reads and writes are
 * PlayerNotes.tsx usePlayerNotes; the staff notes come with the News tab's read.
 */
import { Link } from "wouter";
import { PLAYER_NOTE_MAX } from "@shared/hosted/playerNotes";
import { FEED_EMPTY } from "@shared/news/playerFeed";
import { HAS_PLAYER_PAGES } from "@/lib/sitePages";
import { fmtDay, Loading, LoadError, SmallButton } from "../AppShell";
import { usePlayerNewsFeed } from "../cardTabs/newsParts";
import { StatTabBoundary } from "../cardTabs/statTabParts";
import { usePlayerNotes } from "../PlayerNotes";
import { COLUMN, LINK, MUTED_LINE, Sec } from "./parts";

const AREA = "min-h-[110px] w-full resize-y rounded-md border border-border bg-background px-3 py-2 text-[13px] leading-relaxed text-foreground";

export function DeskNotes({ leagueId, playerId, commissioner }: { leagueId: string; playerId: string; commissioner: boolean }) {
  return (
    <div className={`grid items-start gap-x-7 gap-y-5 [&>*]:min-w-0 ${HAS_PLAYER_PAGES ? "lg:grid-cols-[400px_minmax(0,1fr)]" : ""}`}>
      <StatTabBoundary><Own leagueId={leagueId} playerId={playerId} commissioner={commissioner} /></StatTabBoundary>
      {HAS_PLAYER_PAGES && <StatTabBoundary><Staff playerId={playerId} /></StatTabBoundary>}
    </div>
  );
}

function Own({ leagueId, playerId, commissioner }: { leagueId: string; playerId: string; commissioner: boolean }) {
  const { q, d, mine, setMine, draft, setDraft, editing, setEditing, busy, put, setBy, dirty } = usePlayerNotes(leagueId, playerId);
  if (q.isLoading) return <Loading pad="px-0" />;
  if (!d) return <LoadError pad="px-0" error={q.error ?? new Error("Notes did not load.")} retry={() => q.refetch()} />;
  return (
    <div className={COLUMN}>
      <Sec title="My Note" right="Only you see this">
        {d.readOnly ? <div className={MUTED_LINE}>You are not in this league, so you have no note to write here.</div> : (
          <div className="grid gap-2.5 pt-3">
            <textarea value={mine} maxLength={PLAYER_NOTE_MAX} onChange={(e) => setMine(e.target.value)} aria-label="Your note on him" placeholder="Your note on him" className={AREA} />
            <div className="flex flex-wrap items-center gap-2">
              <SmallButton disabled={busy || !dirty} onClick={() => void put({ scope: "mine", text: mine }, mine.trim() ? "Note saved" : "Note cleared")}>Save note</SmallButton>
              {d.mine && <SmallButton variant="outline" disabled={busy} onClick={() => { setMine(""); void put({ scope: "mine", text: "" }, "Note cleared"); }}>Clear</SmallButton>}
              {d.mine && <span className="text-[12px] text-muted-foreground">Saved {fmtDay(d.mine.at.slice(0, 10))}</span>}
            </div>
          </div>
        )}
      </Sec>
      <Sec title="League Notes" right="The commissioner sets who can post">
        {d.canWrite && (
          <div className="grid justify-items-start gap-2.5 border-b border-border/70 py-3">
            <textarea value={draft} maxLength={PLAYER_NOTE_MAX} onChange={(e) => setDraft(e.target.value)} placeholder="A note for the whole league" className={AREA} aria-label="New league note" />
            <SmallButton disabled={busy || !draft.trim()} onClick={async () => { if (await put({ scope: "league", text: draft }, "League note posted")) setDraft(""); }}>Post note</SmallButton>
          </div>
        )}
        {d.league.length === 0 && <div className={MUTED_LINE}>{!d.canWrite && !d.readOnly ? "The commissioner writes league notes in this league. " : ""}No league notes on him yet.</div>}
        {d.league.map((n) => (
          <div key={n.id} className="border-b border-border/70 px-1 py-2.5 last:border-b-0">
            <div className="flex flex-wrap items-baseline gap-x-2 text-[12px] text-muted-foreground"><b className="font-semibold text-foreground">{n.author}</b><span>{fmtDay(n.at.slice(0, 10))}</span>
              <span className="ml-auto flex gap-3">
                {n.canEdit && d.canWrite && editing?.id !== n.id && <button type="button" className={LINK} onClick={() => setEditing({ id: n.id, text: n.text })}>Edit</button>}
                {n.canDelete && !d.readOnly && <button type="button" className="font-semibold text-destructive hover:underline" onClick={() => void put({ scope: "league", noteId: n.id, text: "" }, "League note deleted")}>Delete</button>}
              </span>
            </div>
            {editing?.id === n.id ? (
              <div className="mt-1.5 grid gap-2">
                <textarea value={editing.text} maxLength={PLAYER_NOTE_MAX} onChange={(e) => setEditing({ id: n.id, text: e.target.value })} className={AREA} aria-label="Edit league note" />
                <div className="flex gap-2"><SmallButton disabled={busy || !editing.text.trim()} onClick={() => { void put({ scope: "league", noteId: n.id, text: editing.text }, "League note saved"); setEditing(null); }}>Save</SmallButton><SmallButton variant="outline" onClick={() => setEditing(null)}>Cancel</SmallButton></div>
              </div>
            ) : <div className="mt-0.5 whitespace-pre-wrap text-[13px] leading-relaxed">{n.text}</div>}
          </div>
        ))}
        {commissioner && (
          <label className="flex items-center justify-between gap-3 border-t border-border/70 px-1 py-3 text-[13px]">Any member may write league notes. Off, only the commissioner does.
            <input type="checkbox" checked={d.by === "members"} onChange={(e) => void setBy(e.target.checked ? "members" : "commissioner")} className="h-4 w-4 shrink-0 accent-[hsl(var(--primary))]" />
          </label>
        )}
      </Sec>
    </div>
  );
}

function Staff({ playerId }: { playerId: string }) {
  const q = usePlayerNewsFeed(playerId);
  const block = q.data?.staffNotes ?? null;
  return (
    <Sec title="Staff Notes" right="From the staff board" testId="card-staff-notes">
      {q.isLoading ? <Loading pad="px-0" /> : q.error ? <LoadError pad="px-0" error={q.error} retry={() => q.refetch()} /> : !block?.notes.length ? <div className={MUTED_LINE}>{FEED_EMPTY.staff}</div> : block.notes.map((n, i) => (
        <div key={n.id} className="grid grid-cols-[70px_minmax(0,1fr)] gap-3.5 border-b border-border/70 px-1 py-3 last:border-b-0">
          <span className="font-display text-[30px] leading-none text-primary" title={n.rankText ?? undefined}>{n.rank != null ? `#${n.rank}` : ""}</span>
          <div>
            <div className="text-[12px] text-muted-foreground"><b className="font-semibold text-foreground">{block.author}</b> · {n.dateText}</div>
            <div className="mt-[3px] text-[13px] leading-[1.55]">{n.excerpt}</div>
            {i === 0 && <Link href={block.url} className={`mt-[5px] inline-block text-[13px] ${LINK}`}>Read the full note</Link>}
          </div>
        </div>
      ))}
    </Sec>
  );
}
