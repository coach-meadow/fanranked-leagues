/**
 * League message board and polls (dynasty build plan 7.1). Threads with
 * replies and an optional poll, pinned threads first. Sits above the chat
 * on every league kind's Chat tab. Fun primitives only.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { SmallButton, Section, rowKeys, BigButton, SheetActions, LoadError } from "./AppShell";
import { Sheet, Field, Toggle, inputCls, errMsg, when } from "./Sheet";
import { BOARD_EMPTY_LINE, BOARD_OFF_LINE, boardAuthorName, boardThreadTitle } from "@shared/hosted/board";

export function BoardPanel({ leagueId, isCommissioner, userId, compact = false }: { leagueId: string; isCommissioner: boolean; userId: string | null; compact?: boolean }) {
  const key = `/api/hosted/leagues/${leagueId}/board`;
  const { data } = useQuery<any>({ queryKey: [key], refetchInterval: 60_000 });
  const [composing, setComposing] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const pad = compact ? "px-4" : "px-6";
  if (!data) return null;
  if (!data.on) return <><Section label="Message Board" /><div className={`${pad} py-3 text-[12px] text-muted-foreground`}>{BOARD_OFF_LINE}</div></>;
  return (
    <>
      <Section label="Message Board" right={<SmallButton variant="outline" onClick={() => setComposing(true)}>New Thread</SmallButton>} />
      {data.threads.length === 0 && <div className={`${pad} py-3 text-[12px] text-muted-foreground`}>{BOARD_EMPTY_LINE}</div>}
      {data.threads.map((t: any, i: number) => (
        <div key={t.id} {...rowKeys(() => setOpen(t.id))} className={`cursor-pointer border-b border-border/70 ${pad} py-2.5 text-[13px] ${i % 2 ? "bg-card" : ""}`}>
          <div className="flex items-center justify-between gap-2"><span className="truncate font-semibold">{t.pinned && <span className="mr-1.5 text-[10px] font-bold text-primary">Pinned</span>}{boardThreadTitle(t)}</span><span className="shrink-0 text-[11px] text-muted-foreground">{t.replies} repl{t.replies === 1 ? "y" : "ies"} · {when(t.lastAt)}</span></div>
          <div className="truncate text-[12px] text-muted-foreground">{boardAuthorName(t.displayName)}{t.body ? `: ${t.body}` : ""}</div>
          {t.poll && <PollBar poll={t.poll} compact />}
        </div>
      ))}
      {composing && <ComposeSheet leagueId={leagueId} queryKey={key} onClose={() => setComposing(false)} />}
      {open && <ThreadSheet leagueId={leagueId} postId={open} listKey={key} isCommissioner={isCommissioner} userId={userId} onClose={() => setOpen(null)} />}
    </>
  );
}

export function PollBar({ poll, compact = false, onVote }: { poll: any; compact?: boolean; onVote?: (i: number) => void }) {
  const t = poll.tally;
  return (
    <div className={compact ? "mt-1" : "mt-2"}>
      {!compact && <div className="text-[13px] font-semibold">{poll.question} <span className="text-[11px] font-normal text-muted-foreground">{poll.open ? (poll.closesAt ? `closes ${when(poll.closesAt)}` : "open") : "closed"} · {t.voters} vote{t.voters === 1 ? "" : "s"}{poll.multi ? " · pick any" : ""}</span></div>}
      {poll.options.map((o: string, i: number) => (
        <button key={i} type="button" disabled={!onVote || !poll.open} onClick={() => onVote?.(i)} className={`mt-1 block w-full text-left ${onVote && poll.open ? "cursor-pointer" : "cursor-default"}`}>
          <div className="flex items-center justify-between text-[12px]"><span className={t.mine.includes(i) ? "font-bold text-primary" : ""}>{o}{t.mine.includes(i) ? " ✓" : ""}</span><span className="tabular-nums text-muted-foreground">{t.counts[i]} · {t.pct[i]}%</span></div>
          <div className="mt-0.5 h-1.5 w-full overflow-hidden rounded bg-muted"><div className={`h-full rounded ${t.leader === i ? "bg-primary" : "bg-muted-foreground/40"}`} style={{ width: `${t.pct[i]}%` }} /></div>
        </button>
      ))}
    </div>
  );
}

/** A new thread being written, with its optional poll: the fields, and the one post. */
export function useNewThread(leagueId: string, queryKey: string, onDone: () => void) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [withPoll, setWithPoll] = useState(false);
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [multi, setMulti] = useState(false);
  const [closes, setCloses] = useState("");
  const [busy, setBusy] = useState(false);
  const post = async () => {
    setBusy(true);
    try {
      const poll = withPoll ? { question, options: options.filter((o) => o.trim()), multi, closesAt: closes ? new Date(closes).toISOString() : null } : undefined;
      await apiRequest("POST", `/api/hosted/leagues/${leagueId}/board`, { title, body, poll });
      toast({ title: "Posted" }); qc.invalidateQueries({ queryKey: [queryKey] }); onDone();
    } catch (e) { toast({ title: "Not posted", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const ready = !busy && !((!title.trim() && !(withPoll && question.trim())) || (!body.trim() && !withPoll));
  const fields = (
    <div className="grid gap-3">
      <Field label="Title"><input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} className={inputCls} placeholder="Trade deadline thoughts" /></Field>
      <Field label="Post"><textarea value={body} onChange={(e) => setBody(e.target.value)} rows={5} maxLength={4000} className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm" /></Field>
      <Toggle label="Add a poll" checked={withPoll} onChange={setWithPoll} />
      {withPoll && (
        <div className="grid gap-2 rounded-md border border-border p-3">
          <Field label="Question"><input value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={120} className={inputCls} /></Field>
          {options.map((o, i) => <input key={i} value={o} onChange={(e) => setOptions(options.map((x, j) => (j === i ? e.target.value : x)))} maxLength={80} placeholder={`Option ${i + 1}`} className={inputCls} />)}
          <div className="flex gap-2">{options.length < 8 && <SmallButton variant="outline" onClick={() => setOptions([...options, ""])}>Add Option</SmallButton>}{options.length > 2 && <SmallButton variant="outline" onClick={() => setOptions(options.slice(0, -1))}>Remove Last</SmallButton>}</div>
          <Toggle label="Members may pick more than one" checked={multi} onChange={setMulti} />
          <Field label="Closes (Optional)"><input type="datetime-local" value={closes} onChange={(e) => setCloses(e.target.value)} className={inputCls} /></Field>
        </div>
      )}
    </div>
  );
  return { fields, post, busy, ready };
}

export function ComposeSheet({ leagueId, queryKey, onClose }: { leagueId: string; queryKey: string; onClose: () => void }) {
  const { fields, post, busy, ready } = useNewThread(leagueId, queryKey, onClose);
  return (
    <Sheet title="New Thread" onClose={onClose} wide>
      {fields}
      <SheetActions>
        <BigButton variant="outline" onClick={onClose}>Cancel</BigButton>
        <BigButton onClick={post} disabled={!ready}>{busy ? "Posting" : "Post"}</BigButton>
      </SheetActions>
    </Sheet>
  );
}

/** One open thread: its read, a reply being written, and the moves on it (vote, pin, remove, reply). */
export function useThread(leagueId: string, postId: string, listKey: string) {
  const key = `/api/hosted/leagues/${leagueId}/board/${postId}`;
  const { data, error } = useQuery<any>({ queryKey: [key], refetchInterval: 30_000 });
  const qc = useQueryClient();
  const { toast } = useToast();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = () => { qc.invalidateQueries({ queryKey: [key] }); qc.invalidateQueries({ queryKey: [listKey] }); };
  const act = async (method: "POST" | "DELETE", path: string, body: any, ok?: string) => { try { await apiRequest(method, path, body); if (ok) toast({ title: ok }); refresh(); return true; } catch (e) { toast({ title: "Not done", description: errMsg(e), variant: "destructive" }); return false; } };
  const send = async () => { if (!text.trim()) return; setBusy(true); if (await act("POST", `${key}/reply`, { body: text })) setText(""); setBusy(false); };
  return { key, data, error, text, setText, busy, act, send };
}

export function ThreadSheet({ leagueId, postId, listKey, isCommissioner, userId, onClose }: { leagueId: string; postId: string; listKey: string; isCommissioner: boolean; userId: string | null; onClose: () => void }) {
  const { key, data, error, text, setText, busy, act, send } = useThread(leagueId, postId, listKey);
  if (!data) return <Sheet title="Thread" onClose={onClose} wide>{error ? <LoadError error={error} pad="px-0" /> : <div className="py-3 text-[13px] text-muted-foreground">Loading.</div>}</Sheet>;
  const canRemove = (uid: string) => isCommissioner || uid === userId;
  return (
    <Sheet title={boardThreadTitle(data)} onClose={onClose} wide>
      <div className="text-[11px] text-muted-foreground">{boardAuthorName(data.displayName)} · {when(data.createdAt)}{data.pinned ? " · pinned" : ""}</div>
      {data.body && <div className="mt-1 whitespace-pre-wrap text-[13px]">{data.body}</div>}
      {data.poll && <PollBar poll={data.poll} onVote={(i) => act("POST", `${key}/vote`, { optionIdx: i })} />}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {isCommissioner && <SmallButton variant="outline" onClick={() => act("POST", `${key}/pin`, { pinned: !data.pinned }, data.pinned ? "Unpinned" : "Pinned")}>{data.pinned ? "Unpin" : "Pin"}</SmallButton>}
        {canRemove(data.userId) && <SmallButton variant="outline" onClick={() => { if (window.confirm("Remove this thread and its replies?")) act("DELETE", key, {}, "Removed").then((ok) => ok && onClose()); }}>Remove</SmallButton>}
      </div>
      <div className="mt-3 max-h-[40dvh] overflow-y-auto rounded-md border border-border">
        {data.replies.length === 0 && <div className="px-3 py-2 text-[12px] text-muted-foreground">No replies yet.</div>}
        {data.replies.map((r: any) => (
          <div key={r.id} className="border-b border-border/70 px-3 py-2 text-[13px] last:border-0">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground"><span><b className="text-foreground">{boardAuthorName(r.displayName)}</b> · {when(r.createdAt)}</span>{canRemove(r.userId) && <button type="button" onClick={() => act("DELETE", `/api/hosted/leagues/${leagueId}/board/${r.id}`, {})} className="underline">Remove</button>}</div>
            <div className="whitespace-pre-wrap">{r.body}</div>
          </div>
        ))}
      </div>
      <div className="mt-2 flex gap-2"><input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !busy && send()} placeholder="Reply" maxLength={4000} className={`${inputCls} min-w-0 flex-1`} /><SmallButton onClick={send} disabled={busy || !text.trim()}>Reply</SmallButton></div>
    </Sheet>
  );
}
