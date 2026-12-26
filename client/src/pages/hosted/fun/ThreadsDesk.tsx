/**
 * The Threads page of the desktop Chat tab: the message board's threads on the
 * left, the open one on the right. New Thread opens the form, its poll included, in the thread's place. The reads and
 * writes are the board's own (BoardPanel.tsx).
 */
import { useQuery } from "@tanstack/react-query";
import { BOARD_EMPTY_LINE, boardAuthorName, boardThreadTitle } from "@shared/hosted/board";
import { Avatar, FOCUS, LoadError, SmallButton } from "./AppShell";
import { useNewThread, useThread } from "./BoardPanel";
import type { ChatTeam } from "./ChatPanel";
import { Card, CardHead } from "./DesktopShell";
import { FrameBand } from "./leagueFrame";
import { inputCls, when } from "./Sheet";
import { teamInitials } from "./teamInitials";
import { markThreadSeen, repliesSeen } from "./threadSeen";

type TeamOf = (m: { userId: string; displayName: string | null }) => ChatTeam | null;
/** The thread mark on the link that opens the form in place of a thread. */
export const NEW_THREAD = "new";

/** A poll as bars to press: each option's share fills its button. */
function PollButtons({ poll, onVote }: { poll: any; onVote: (i: number) => void }) {
  const t = poll.tally;
  return (
    <div className="max-w-[620px]">
      <div className="mb-2 text-[13px] font-semibold">{poll.question} <span className="font-normal text-[12px] text-muted-foreground">{[poll.open ? (poll.closesAt ? `closes ${when(poll.closesAt)}` : "open") : "closed", `${t.voters} vote${t.voters === 1 ? "" : "s"}`, poll.multi ? "pick any" : null].filter(Boolean).join(", ")}</span></div>
      <div className="grid gap-1.5">
        {poll.options.map((o: string, i: number) => {
          const mine = t.mine.includes(i);
          return (
            <button key={i} type="button" data-no-touch-target aria-pressed={mine} disabled={!poll.open} onClick={() => onVote(i)} className={`relative flex items-center gap-3.5 overflow-hidden rounded-[7px] border px-3 py-[9px] text-left text-[13px] ${mine ? "border-primary ring-1 ring-inset ring-primary" : "border-border"} ${poll.open ? "hover:border-primary" : ""} ${FOCUS}`}>
              <i aria-hidden className="absolute inset-y-0 left-0 bg-primary/20" style={{ width: `${t.pct[i]}%` }} />
              <span className="relative min-w-0 flex-1">{o}</span>
              <b className="relative font-semibold tabular-nums">{t.counts[i]}</b>
              <b className="relative w-9 text-right font-semibold tabular-nums text-muted-foreground">{t.pct[i]}%</b>
            </button>
          );
        })}
      </div>
    </div>
  );
}

const Who = ({ m, at, teamOf, size = 32 }: { m: { userId: string; displayName: string | null }; at: string; teamOf: TeamOf; size?: number }) => {
  const team = teamOf(m);
  return <><Avatar text={teamInitials(team?.name ?? m.displayName ?? "Manager")} src={team?.logo} size={size} title={team?.name} teamId={team?.id} /><span className="text-[12px] text-muted-foreground"><span className="text-[13px] font-semibold text-primary">{boardAuthorName(m.displayName)}</span> {[team?.name, when(at)].filter(Boolean).join(", ")}</span></>;
};

function OpenThread({ leagueId, postId, listKey, isCommissioner, userId, teamOf, onGone }: { leagueId: string; postId: string; listKey: string; isCommissioner: boolean; userId: string | null; teamOf: TeamOf; onGone: () => void }) {
  const { key, data, error, text, setText, busy, act, send } = useThread(leagueId, postId, listKey);
  if (!data) return error ? <LoadError error={error} pad="px-5" /> : <div className="px-5 py-4 text-[13px] text-muted-foreground">Loading.</div>;
  const canRemove = (uid: string) => isCommissioner || (!!userId && uid === userId);
  const link = `text-[12px] font-semibold text-primary hover:underline ${FOCUS}`;
  return (
    <>
      <div className="px-5 py-4">
        <div className="flex items-center gap-3">
          <Who m={data} at={data.createdAt} teamOf={teamOf} />
          <span className="ml-auto flex items-center gap-3">
            {isCommissioner && <button type="button" data-no-touch-target className={link} onClick={() => act("POST", `${key}/pin`, { pinned: !data.pinned }, data.pinned ? "Unpinned" : "Pinned")}>{data.pinned ? "Unpin" : "Pin"}</button>}
            {canRemove(data.userId) && <SmallButton variant="outline" size="xs" onClick={() => { if (window.confirm("Remove this thread and its replies?")) act("DELETE", key, {}, "Removed").then((ok) => ok && onGone()); }}>Remove</SmallButton>}
          </span>
        </div>
        {data.body && <p className="max-w-[820px] whitespace-pre-wrap pt-3 text-[14px] leading-relaxed">{data.body}</p>}
        {data.poll && <div className="pt-3"><PollButtons poll={data.poll} onVote={(i) => act("POST", `${key}/vote`, { optionIdx: i })} /></div>}
      </div>
      <FrameBand className="border-t">{data.replies.length} {data.replies.length === 1 ? "reply" : "replies"}</FrameBand>
      {data.replies.map((r: any) => (
        <div key={r.id} className="border-b border-border/70 px-5 py-2.5 text-[13px]">
          <div className="flex items-center gap-2.5"><Who m={r} at={r.createdAt} teamOf={teamOf} size={26} />{canRemove(r.userId) && <button type="button" data-no-touch-target className={`ml-auto ${link}`} onClick={() => act("DELETE", `/api/hosted/leagues/${leagueId}/board/${r.id}`, {})}>Remove</button>}</div>
          <div className="whitespace-pre-wrap pl-9 pt-0.5 leading-relaxed">{r.body}</div>
        </div>
      ))}
      <div className="flex gap-2 px-5 py-3"><input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !busy && send()} placeholder="Reply" aria-label="Reply" maxLength={4000} className={`${inputCls} min-w-0 flex-1`} /><SmallButton onClick={send} disabled={busy || !text.trim()} className="h-10">Send</SmallButton></div>
    </>
  );
}

function NewThread({ leagueId, listKey, onDone }: { leagueId: string; listKey: string; onDone: () => void }) {
  const { fields, post, busy, ready } = useNewThread(leagueId, listKey, onDone);
  return (
    <div className="max-w-[760px] px-5 py-4">
      <div className="pb-3 font-display text-[22px] leading-none text-secondary dark:text-foreground">New Thread</div>
      {fields}
      <div className="mt-3 flex justify-end gap-2"><SmallButton variant="outline" onClick={onDone}>Cancel</SmallButton><SmallButton onClick={post} disabled={!ready}>{busy ? "Posting" : "Post"}</SmallButton></div>
    </div>
  );
}

export function ThreadsDesk({ leagueId, isCommissioner, userId, teamOf, open, setOpen }: { leagueId: string; isCommissioner: boolean; userId: string | null; teamOf: TeamOf; /** The thread the link names, NEW_THREAD for the form, or null for the first. */ open: string | null; setOpen: (id: string | null) => void }) {
  const listKey = `/api/hosted/leagues/${leagueId}/board`;
  const board = useQuery<any>({ queryKey: [listKey], refetchInterval: 60_000 });
  const threads: any[] = board.data?.threads ?? [];
  const writing = open === NEW_THREAD;
  const current = writing ? null : threads.find((t) => t.id === open) ?? threads[0] ?? null;
  const pick = (t: any) => { markThreadSeen(leagueId, t.id, t.replies ?? 0); setOpen(t.id); };
  const sub = (t: any) => {
    const fresh = (t.replies ?? 0) - repliesSeen(leagueId, t.id);
    return [t.pinned ? "Pinned" : null, t.poll ? `Poll, ${t.poll.tally.voters} vote${t.poll.tally.voters === 1 ? "" : "s"}` : null, fresh > 0 && t.id !== current?.id ? `${fresh} new` : t.replies > 0 || !(t.pinned || t.poll) ? `${t.replies} ${t.replies === 1 ? "reply" : "replies"}` : null].filter(Boolean).join(", ");
  };
  return (
    <Card>
      <CardHead title="Threads" right={<SmallButton size="xs" onClick={() => setOpen(NEW_THREAD)}>New Thread</SmallButton>} />
      <div className="grid min-h-[380px] grid-cols-[230px_minmax(0,1fr)]">
        <nav aria-label="Threads" className="border-r border-border bg-muted/40">
          {threads.map((t) => {
            const on = t.id === current?.id;
            return (
              <button key={t.id} type="button" data-no-touch-target aria-current={on ? "true" : undefined} onClick={() => pick(t)} className={`block w-full border-b border-border px-5 py-2.5 text-left text-[13px] ${on ? "bg-background shadow-[inset_3px_0_0_hsl(var(--primary))]" : "hover:bg-background/60"} ${FOCUS}`}>
                <b className={`block font-semibold leading-snug [overflow-wrap:anywhere] ${on ? "text-primary" : ""}`}>{boardThreadTitle(t)}</b>
                <span className="block text-[12px] text-muted-foreground">{sub(t)}</span>
              </button>
            );
          })}
        </nav>
        <div className="min-w-0">
          {writing ? <NewThread leagueId={leagueId} listKey={listKey} onDone={() => setOpen(null)} />
            : current ? <OpenThread key={current.id} leagueId={leagueId} postId={current.id} listKey={listKey} isCommissioner={isCommissioner} userId={userId} teamOf={teamOf} onGone={() => setOpen(null)} />
            : <div className="px-5 py-4 text-[13px] text-muted-foreground">{board.isLoading ? "Loading." : BOARD_EMPTY_LINE}</div>}
        </div>
      </div>
    </Card>
  );
}
