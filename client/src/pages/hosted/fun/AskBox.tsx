/**
 * The Ask box: one box at the top of League Settings and of the setup
 * wizard. As someone types, the settings that match drop down under it (a full-screen panel on the phone); picking
 * one takes them to that setting. With `ask`, Enter or the Ask button sends the question for an answer in plain
 * words, with the setting it names and a Go to This Setting button. The page says what matches, how a question is
 * answered and what a pick does; this component draws the box.
 *
 A 38px box with a search icon, a primary border while open; a 640px panel
 * under it with a 10px radius, the border token and a soft shadow; rows of a 13.5px semibold name over a 12px muted
 * place, 36px tall (44px on the phone). The phone opens a full-screen panel with its own box and a Cancel link.
 *
 * A change request (PR4b, League Settings only): the answer card shows the league's current value of the setting, and
 * a Draft Change box under the answer with every setting the change moves, before and after, and Confirm Change.
 * Nothing changes before Confirm; the page decides what Confirm does.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Search, X } from "lucide-react";
import { errMsg } from "@/lib/errMsg";

export interface AskMatch {
  id: string;
  /** The setting's name, Title Case. */
  label: string;
  /** Where it lives: "Transactions, Waivers and Free Agents". */
  where: string;
  /** A line under the place, such as "Set after the league is created." */
  note?: string;
  /** The league's current value, shown as "Your League: 14". */
  value?: string;
  /** What a pick does. A match with nothing to open (a setting for later) draws as a plain line. */
  onPick?: () => void;
  /** The answer card's button words, when a pick does more than go there. Go to This Setting otherwise. */
  action?: string;
}

/** An answer to a question, with the settings it names, ready to draw. */
export interface AskReply {
  text: string;
  /** The setting the answer is about, with its Go to This Setting button. */
  primary?: AskMatch;
  related: AskMatch[];
  /** The change asked for, drafted on request: the box shows it with Confirm Change. */
  draft?: () => Promise<AskDraft>;
}

/** A drafted change: every setting it moves, or why it could not be drafted; confirm applies it. */
export interface AskDraft {
  changes: { path: string; label: string; before: string; after: string }[];
  problem: string | null;
  confirm?: () => Promise<void>;
}

/** Where a drafted change stands in the box. */
export type DraftState =
  | { kind: "loading" }
  | { kind: "ready"; draft: AskDraft; error?: string }
  | { kind: "saving"; draft: AskDraft }
  | { kind: "saved" }
  | { kind: "cancelled" }
  | { kind: "failed"; message: string };

type Mode = { kind: "list" } | { kind: "thinking"; q: string } | { kind: "answer"; q: string; reply: AskReply; draft?: DraftState } | { kind: "error"; q: string; message: string };

export function AskBox({ compact, placeholder, phonePlaceholder, matches, ask, suggestions = [], suggestionsTitle = "Common Questions", phoneTrigger }: {
  /** The phone layout: a bar that opens a full-screen panel. */
  compact: boolean;
  placeholder: string;
  /** A shorter placeholder for the phone's narrower box. */
  phonePlaceholder?: string;
  /** The settings that match what is typed, best first. */
  matches: (query: string) => AskMatch[];
  /** Answers a question. Without it, Enter takes the first match. */
  ask?: (question: string) => Promise<AskReply>;
  /** Questions to offer while the box is empty. */
  suggestions?: readonly string[];
  suggestionsTitle?: string;
  /** A phone page's own row that opens the panel (the hosted phone wizard's gray search row, Hosted Leagues on Phones),
   *  in place of the bordered bar. The panel then opens on document.body, outside that page's styles. */
  phoneTrigger?: (open: () => void, query: string) => ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>({ kind: "list" });
  const asked = useRef(0);
  const found = query.trim() ? matches(query) : [];
  const close = () => setOpen(false);
  const pick = (m: AskMatch) => { if (!m.onPick) return; setOpen(false); m.onPick(); };
  const send = (q: string) => {
    const question = q.trim();
    if (!ask || !question) return;
    const n = ++asked.current;
    setQuery(question);
    setOpen(true);
    setMode({ kind: "thinking", q: question });
    ask(question)
      .then((reply) => {
        if (n !== asked.current) return;
        setMode({ kind: "answer", q: question, reply, draft: reply.draft ? { kind: "loading" } : undefined });
        reply.draft?.()
          .then((draft) => setDraft(n, { kind: "ready", draft }))
          .catch((e) => setDraft(n, { kind: "failed", message: errMsg(e) }));
      })
      .catch((e) => { if (n === asked.current) setMode({ kind: "error", q: question, message: errMsg(e) }); });
  };
  // A draft's state, kept only while its question is still the one on screen.
  const setDraft = (n: number, draft: DraftState) => setMode((m) => (n === asked.current && m.kind === "answer" ? { ...m, draft } : m));
  const confirmDraft = () => {
    if (mode.kind !== "answer" || mode.draft?.kind !== "ready" || !mode.draft.draft.confirm) return;
    const n = asked.current, draft = mode.draft.draft;
    setDraft(n, { kind: "saving", draft });
    draft.confirm!()
      .then(() => setDraft(n, { kind: "saved" }))
      .catch((e) => setDraft(n, { kind: "ready", draft, error: errMsg(e) }));
  };
  const cancelDraft = () => setDraft(asked.current, { kind: "cancelled" });
  const type = (v: string) => { setQuery(v); setOpen(true); setMode({ kind: "list" }); };
  const again = () => { asked.current++; setQuery(""); setMode({ kind: "list" }); };
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") { e.preventDefault(); close(); return; }
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (ask) { send(query); return; }
    const first = found.find((m) => m.onPick);
    if (first) pick(first);
  };
  const box = (autoFocus: boolean, ph: string) => (
    <input
      type="search"
      value={query}
      autoFocus={autoFocus}
      autoComplete="off"
      onChange={(e) => type(e.target.value)}
      // Clicking the box opens it even while it already has focus (after Escape), and after an answer the old question
      // is selected, so typing a new one replaces it instead of running on.
      onClick={() => setOpen(true)}
      onFocus={(e) => { setOpen(true); if (mode.kind === "answer") e.currentTarget.select(); }}
      onKeyDown={onKey}
      placeholder={ph}
      aria-label={ph}
      className="min-w-0 flex-1 bg-transparent text-[13.5px] text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
    />
  );
  const tail = query ? (
    <>
      <button type="button" aria-label="Clear" onClick={again} className="flex h-7 w-7 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground"><X className="h-3.5 w-3.5" /></button>
      {ask && <button type="button" onClick={() => send(query)} className={`shrink-0 rounded-md bg-primary px-3 font-bold text-primary-foreground ${compact ? "h-[34px] text-[13px]" : "h-7 text-[12.5px]"}`}>Ask</button>}
    </>
  ) : null;
  const body = (
    <AskPanelBody
      mode={mode} query={query} found={found} compact={compact} canAsk={!!ask}
      suggestions={suggestions} suggestionsTitle={suggestionsTitle}
      onPick={pick} onSend={send} onAgain={again} onConfirmDraft={confirmDraft} onCancelDraft={cancelDraft}
    />
  );

  if (compact) {
    const panel = open && (
      <PhonePanel>
        <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2.5">
          <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-lg border border-primary bg-background pl-2.5 pr-1">
            <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            {box(true, phonePlaceholder ?? placeholder)}
            {tail}
          </label>
          <button type="button" onClick={close} className="h-11 shrink-0 px-1 text-[14px] font-bold text-primary">Cancel</button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4 pt-2.5">{body}</div>
      </PhonePanel>
    );
    return (
      <>
        {phoneTrigger ? phoneTrigger(() => setOpen(true), query) : (
          <button type="button" onClick={() => setOpen(true)} className="flex h-11 w-full items-center gap-2 rounded-lg border border-input bg-background px-3 text-left text-[14px]">
            <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            <span className={`min-w-0 break-words ${query ? "text-foreground" : "text-muted-foreground"}`}>{query || (phonePlaceholder ?? placeholder)}</span>
          </button>
        )}
        {panel && (phoneTrigger ? createPortal(panel, document.body) : panel)}
      </>
    );
  }
  const showPanel = open && (query.trim().length > 0 || (!!ask && suggestions.length > 0));
  return (
    <div className="relative">
      {showPanel && <button type="button" aria-label="Close" tabIndex={-1} onClick={close} className="fixed inset-0 z-40 cursor-default bg-slate-900/15 dark:bg-black/40" />}
      {/* Above the backdrop only while the panel is open: at rest it scrolls under the site header like the rest of the page. */}
      <label className={`relative flex h-[38px] items-center gap-2 rounded-lg border bg-background pl-3 pr-1.5 ${showPanel ? "z-50 border-primary" : "border-input"}`}>
        <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        {box(false, placeholder)}
        {tail}
      </label>
      {showPanel && (
        <div role="dialog" aria-label="Ask" className="absolute left-1/2 top-[calc(100%+6px)] z-50 max-h-[520px] w-[min(640px,calc(100vw-32px))] -translate-x-1/2 overflow-y-auto rounded-[10px] border border-border bg-background p-2.5 shadow-[0_14px_34px_rgba(19,35,57,0.18)]">
          {body}
        </div>
      )}
    </div>
  );
}

/** The phone's full-screen panel, above the page and its bottom bar. Cancel or Escape closes it. */
function PhonePanel({ children }: { children: React.ReactNode }) {
  // The page under the panel stays still while it is open.
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, []);
  return <div role="dialog" aria-modal="true" aria-label="Ask" className="fixed inset-0 z-[60] flex flex-col bg-background">{children}</div>;
}

const HEAD = "px-2 pb-1.5 pt-1 font-display text-[17px] leading-none";

/** What the panel shows: questions to try, the matches as you type, the wait, or the answer. */
export function AskPanelBody({ mode, query, found, compact, canAsk, suggestions, suggestionsTitle, onPick, onSend, onAgain, onConfirmDraft, onCancelDraft }: {
  mode: Mode; query: string; found: AskMatch[]; compact: boolean; canAsk: boolean;
  suggestions: readonly string[]; suggestionsTitle: string;
  onPick: (m: AskMatch) => void; onSend: (q: string) => void; onAgain: () => void;
  onConfirmDraft?: () => void; onCancelDraft?: () => void;
}) {
  const row = compact ? "min-h-11" : "min-h-9";
  if (mode.kind === "thinking") return <div className="px-2 py-3 text-[13.5px] text-muted-foreground" role="status">Looking this up.</div>;
  if (mode.kind === "answer") return <AskAnswerCard question={mode.q} reply={mode.reply} draft={mode.draft} compact={compact} onPick={onPick} onAgain={onAgain} onConfirmDraft={onConfirmDraft} onCancelDraft={onCancelDraft} />;
  if (!query.trim()) {
    if (!canAsk || !suggestions.length) return null;
    return (
      <div>
        <div className={HEAD}>{suggestionsTitle}</div>
        {suggestions.map((q) => <button key={q} type="button" onClick={() => onSend(q)} className={`block w-full rounded-md px-2 py-1.5 text-left text-[13.5px] text-foreground hover:bg-muted ${row}`}>{q}</button>)}
      </div>
    );
  }
  return (
    <div>
      {mode.kind === "error" && <div className="px-2 pb-2 pt-1 text-[13px] text-destructive" role="alert">{mode.message}</div>}
      {canAsk && (
        <button type="button" onClick={() => onSend(query)} className={`mb-1 flex w-full items-center justify-between gap-3 rounded-md bg-primary/10 px-2.5 py-1.5 text-left text-[13.5px] text-foreground ${row}`}>
          <span className="min-w-0"><b>Ask:</b> {query}</span>
          {!compact && <span className="shrink-0 text-[11.5px] text-muted-foreground">Press Enter</span>}
        </button>
      )}
      <AskMatches query={query} found={found} compact={compact} onPick={onPick} canAsk={canAsk} />
    </div>
  );
}

/** The answer: the question, the answer in plain words, the setting it names with a way there, and related ones. */
export function AskAnswerCard({ question, reply, draft, compact, onPick, onAgain, onConfirmDraft, onCancelDraft }: {
  question: string; reply: AskReply; draft?: DraftState; compact: boolean; onPick: (m: AskMatch) => void; onAgain: () => void;
  onConfirmDraft?: () => void; onCancelDraft?: () => void;
}) {
  const p = reply.primary;
  return (
    <div>
      <div className="px-2 pt-1.5">
        <div className="text-[12.5px] text-muted-foreground">{question}</div>
        <div className="mt-1.5 text-[14.5px] leading-normal text-foreground">{reply.text}</div>
        {draft && <DraftBox state={draft} compact={compact} onConfirm={onConfirmDraft} onCancel={onCancelDraft} />}
        {p && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg border border-border px-3 py-2.5">
            <span className="min-w-0 flex-[1_1_180px]">
              <span className="block text-[13.5px] font-semibold text-foreground">{p.label}</span>
              <span className="block text-[12px] text-muted-foreground">{p.where}</span>
              {p.note && <span className="block text-[12px] text-muted-foreground">{p.note}</span>}
              {p.value && <span className="mt-0.5 block text-[12.5px] text-foreground">Your League: <b>{p.value}</b></span>}
            </span>
            {p.onPick && <button type="button" onClick={() => onPick(p)} className={`rounded-md bg-primary px-3.5 text-[13px] font-bold text-primary-foreground ${compact ? "h-11 basis-full" : "h-9"}`}>{p.action ?? "Go to This Setting"}</button>}
          </div>
        )}
      </div>
      {reply.related.length > 0 && <>
        <div className={`${HEAD} pt-3.5`}>Also Related</div>
        <AskMatches query="related" found={reply.related} compact={compact} onPick={onPick} heading={false} />
      </>}
      <div className="mt-2.5 flex items-center justify-between gap-3 border-t border-border px-2 pt-2.5">
        <button type="button" onClick={onAgain} className="min-h-8 text-[13px] font-bold text-primary">Ask Something Else</button>
      </div>
    </div>
  );
}

/** A drafted change: what it moves, before and after, with Confirm Change and Cancel; or why it could not be drafted. */
export function DraftBox({ state, compact, onConfirm, onCancel }: { state: DraftState; compact: boolean; onConfirm?: () => void; onCancel?: () => void }) {
  const btn = `rounded-md px-3.5 text-[13px] font-bold ${compact ? "h-11 flex-1" : "h-9"}`;
  const shell = (body: React.ReactNode) => (
    <div className="mt-3 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2.5">
      <div className="text-[13.5px] font-semibold text-foreground">Draft Change</div>
      {body}
    </div>
  );
  if (state.kind === "loading") return shell(<div className="mt-1 text-[12.5px] text-muted-foreground" role="status">Drafting the change.</div>);
  if (state.kind === "saved") return shell(<div className="mt-1 text-[12.5px] font-semibold text-foreground" role="status">Changed. The page now shows the new setting.</div>);
  if (state.kind === "cancelled") return shell(<div className="mt-1 text-[12.5px] text-muted-foreground">Not changed.</div>);
  if (state.kind === "failed") return shell(<div className="mt-1 text-[12.5px] text-destructive" role="alert">{state.message}</div>);
  const { changes, problem, confirm } = state.draft;
  const saving = state.kind === "saving";
  const canConfirm = !problem && changes.length > 0 && !!confirm;
  return shell(
    <>
      {changes.length > 0 && (
        <ul className="mt-1 space-y-0.5 text-[13px] text-foreground">
          {changes.map((c) => <li key={c.path}><span className="font-semibold">{c.label}:</span> {c.before} <span aria-label="becomes">→</span> {c.after}</li>)}
        </ul>
      )}
      {problem && <div className="mt-1 text-[12.5px] text-muted-foreground">{problem}</div>}
      {state.kind === "ready" && state.error && <div className="mt-1 text-[12.5px] text-destructive" role="alert">{state.error}</div>}
      {canConfirm && <>
        <div className="mt-2.5 flex gap-2">
          <button type="button" onClick={onConfirm} disabled={saving} className={`${btn} bg-primary text-primary-foreground disabled:opacity-60`}>{saving ? "Saving" : "Confirm Change"}</button>
          <button type="button" onClick={onCancel} disabled={saving} className={`${btn} border border-border text-foreground`}>Cancel</button>
        </div>
        <div className="mt-1.5 text-[12px] text-muted-foreground">Nothing changes until you confirm.</div>
      </>}
    </>,
  );
}

/** The list under the box: the settings that match, or a line saying none do. */
export function AskMatches({ query, found, compact, onPick, heading = true, canAsk = false }: { query: string; found: AskMatch[]; compact: boolean; onPick: (m: AskMatch) => void; heading?: boolean; /** Answers are on: say the Ask button checks every rule. */ canAsk?: boolean }) {
  if (!query.trim()) return null;
  const row = compact ? "min-h-11" : "min-h-9";
  return (
    <div>
      {heading && found.length > 0 && <div className={HEAD}>Settings That Match</div>}
      {found.map((m) => {
        const text = (
          <span className="min-w-0">
            <span className="block text-[13.5px] font-semibold text-foreground">{m.label}</span>
            <span className="block text-[12px] text-muted-foreground">{m.where}</span>
            {m.note && <span className="block text-[12px] text-muted-foreground">{m.note}</span>}
          </span>
        );
        return m.onPick
          ? <button key={m.id} type="button" onClick={() => onPick(m)} className={`flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left hover:bg-muted ${row}`}>{text}</button>
          : <div key={m.id} className={`flex w-full items-center gap-3 px-2 py-1.5 ${row}`}>{text}</div>;
      })}
      {heading && found.length === 0 && <div className="px-2 pb-1 pt-3 text-[13px] text-muted-foreground">No setting matches those words.{canAsk ? " Press Ask to check every rule." : ""}</div>}
    </div>
  );
}
