import { siteName } from "../../../../../league-site/identity";
/**
 * The constitution written from League Settings:
 * the commissioner's editor (articles by chapter, the answers, edit / put back / remove / add, publish, signatures,
 * print) and the settings-changed review. The words come from shared/hosted/constitutionTemplate.ts; the server builds
 * the published version from the league's own settings, so this page only shows and sends the commissioner's changes.
 */
import { useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "./Sheet";
import type { RuleBook } from "@shared/hosted/rulesBook";
import {
  ANSWER_QUESTIONS, CHAPTER_TITLES, STATUS_LABELS, applyStaleChoices, articleChanges, buildTemplate, emptySource, mergeArticles, staleDefault,
  staleOpen, templateLeagueOf, wordDiff, type AnswerKey, type ChapterKey, type ConstitutionAnswers, type ConstitutionSource, type MergedArticle,
  type PublishedArticle, type StaleArticle, type StaleChoice,
} from "@shared/hosted/constitutionTemplate";
import { siteHasAi } from "@/lib/sitePages";
import { ArticleFindings, ConstitutionPaste, Opt, RuleCheckPanel, WriteRulePanel, useRuleCheck, withWording, type OwnArticle } from "./ConstitutionAi";
import type { RuleFinding } from "@shared/hosted/constitutionAi";
import "./constitutionStyles";

/** The constitution read as the GET route sends it. */
export interface ConstitutionData {
  current: { version: number; body: string; summary: string | null; at: string; byName: string | null } | null;
  history: { version: number; summary: string | null; at: string; byName: string | null }[];
  acked: boolean; acks: number; readers: number;
  articles: PublishedArticle[] | null; fromSettings: boolean;
  requireSign: boolean; signed: number; managers: number | null;
  mySignature: { first: string; last: string; at: string } | null;
  commish: { offered: boolean; source: ConstitutionSource | null; stale: StaleArticle[] } | null;
}

const CHIP: Record<string, string> = { settings: "chip-settings", answers: "chip-answers", edited: "chip-edited", added: "chip-added", removed: "chip-removed" };
const CHAPTERS: ChapterKey[] = ["game", "contracts", "runs", "added"];
const newId = () => `add-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/** A clean page with the articles, for the browser's Print or Save as PDF. */
export function printConstitution(leagueName: string, versionLine: string, articles: { n: number | null; title: string; chapter: ChapterKey; body: string }[]) {
  const w = window.open("", "_blank");
  if (!w) return;
  const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  let chapter: ChapterKey | null = null;
  const parts: string[] = [];
  for (const a of articles) {
    if (a.n == null) continue;
    if (a.chapter !== chapter) { chapter = a.chapter; parts.push(`<h2>${esc(CHAPTER_TITLES[a.chapter])}</h2>`); }
    parts.push(`<h3>${a.n}. ${esc(a.title)}</h3><p>${esc(a.body)}</p>`);
  }
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(leagueName)} Constitution</title><style>body{font-family:Inter,Arial,sans-serif;color:#132339;max-width:720px;margin:40px auto;padding:0 24px;line-height:1.6}h1{font-size:30px;margin:0}h2{font-size:13px;color:#5C6F8A;margin:28px 0 0}h3{font-size:18px;margin:18px 0 4px}p{white-space:pre-wrap;margin:0;font-size:14px}.sub{color:#5C6F8A;font-size:13px;margin-top:4px}</style></head><body><h1>${esc(leagueName)} Constitution</h1><div class="sub">${esc(versionLine)}</div>${parts.join("")}</body></html>`);
  w.document.close();
  w.focus();
  w.print();
}

function Diff({ a, b, side }: { a: string; b: string; side: "before" | "after" }) {
  const d = wordDiff(a, b)[side];
  return <>{d.map((p, i) => <span key={i} className={p.k === "del" ? "w-del" : p.k === "add" ? "w-add" : undefined}>{p.t}</span>)}</>;
}

function Switch({ on, label, onToggle }: { on: boolean; label: string; onToggle: () => void }) {
  return <button type="button" className={`sw${on ? " on" : ""}`} onClick={onToggle} aria-label={label} aria-pressed={on}><span className="sw-k" /></button>;
}

/** The Publish panel: what changes, the chat summary, publish; then the done line with the chat post. */
function PublishPanel({ version, lines, note, summary, setSummary, blocked, busy, done, chatLine, onPublish, label, warn }: {
  version: number | null; lines: string[]; note: string | null; summary: string; setSummary: (v: string) => void; blocked: string | null;
  busy: boolean; done: number | null; chatLine: string; onPublish: () => void;
  /** Rule Check before publishing (editor only): the button's words, and what it found still open. */
  label?: string; warn?: string | null;
}) {
  const next = (version ?? 0) + 1;
  return (
    <div className="panel">
      <div className="panel-h"><div className="panel-t">{done ? "Published" : "Publish"}</div><div className="panel-s">{done ? `Version ${done} is live` : version ? `Version ${version} is live` : "Not published yet"}</div></div>
      <div className="panel-b">
        {done ? (
          <>
            <div className="done"><div className="done-t">Version {done} is live.</div>Every manager is asked to read it again. League chat has the change:</div>
            <div className="chat" style={{ marginTop: 10 }}>
              <div className="chat-av">FR</div>
              <div><div className="chat-who">{siteName()} <span className="chat-when">· just now</span></div><div>{chatLine}</div></div>
            </div>
          </>
        ) : (
          <>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>{version ? `Changes Since Version ${version}` : "Your First Version"}</div>
            {lines.length > 0 ? (
              <>
                <div className="pub-list">{lines.map((c) => <div key={c} className="pub-li"><div className="pub-dot" /><div>{c}</div></div>)}</div>
                {note && <div className="muted" style={{ fontSize: 12.5, marginBottom: 12 }}>{note}</div>}
                <label className="lbl" htmlFor="cn-sum">What Changed, for League Chat</label>
                <input id="cn-sum" className="inp" value={summary} maxLength={200} onChange={(e) => setSummary(e.target.value)} />
                {blocked && <div className="warn" style={{ marginTop: 12 }}>{blocked}</div>}
                {!blocked && warn && <div className="warn" style={{ marginTop: 12 }}>{warn}</div>}
                <button type="button" className="btn" style={{ width: "100%", marginTop: 12 }} disabled={busy || !!blocked} onClick={onPublish}>{busy ? "Publishing" : label ?? `Publish Version ${next}`}</button>
              </>
            ) : (
              <div className="pub-none">No changes yet. Edit an article, an answer or a rule and it shows here.</div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function SigningPanel({ on, onToggle, onPrint }: { on: boolean; onToggle: () => void; onPrint: () => void }) {
  return (
    <div className="panel">
      <div className="panel-h"><div className="panel-t">Signatures</div><div className="panel-s">On by default</div></div>
      <div className="panel-b" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
          <Switch on={on} label="Require managers to sign" onToggle={onToggle} />
          <div>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>Require Managers to Sign</div>
            <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>{on ? "On. Every manager signs each version with a first and last name. The Rules tab shows who still needs to sign. Turn it off if your league does not need signatures." : "Off. No signatures: managers mark each version read instead."}</div>
          </div>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 6 }} onClick={onPrint}>Print or Save as PDF</button>
      </div>
    </div>
  );
}

const chatLineFor = (version: number, summary: string, sign: boolean) => `The constitution is now version ${version}${summary.trim() ? `: ${summary.trim()}` : ""}. ${sign ? "Read and sign it on the Rules tab." : "Read it on the Rules tab."}`;

/** Publishing and the signatures switch, shared by the editor and the review. */
function usePublish(leagueId: string, data: ConstitutionData) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const key = `/api/hosted/leagues/${leagueId}/constitution`;
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ version: number; line: string } | null>(null);
  const [sign, setSign] = useState(data.fromSettings ? data.requireSign : true);
  const publish = async (source: ConstitutionSource, summary: string) => {
    setBusy(true);
    try {
      const r = await apiRequest("POST", `${key}/publish`, { source, summary: summary.trim() || null, requireSign: sign });
      const j = await r.json();
      setDone({ version: j.version, line: chatLineFor(j.version, summary, sign) });
      qc.invalidateQueries({ queryKey: [key] });
    } catch (e) { toast({ title: "Not published", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const toggleSign = async () => {
    const next = !sign;
    setSign(next);
    if (!data.fromSettings) return;
    try { await apiRequest("PUT", `${key}/signing`, { requireSign: next }); qc.invalidateQueries({ queryKey: [key] }); toast({ title: next ? "Signatures are on" : "Signatures are off" }); }
    catch (e) { setSign(!next); toast({ title: "Not changed", description: errMsg(e), variant: "destructive" }); }
  };
  return { busy, done, sign, publish, toggleSign };
}

interface EditorProps { league: any; franchises: any[]; book: RuleBook; data: ConstitutionData; onClose: () => void; onReview: () => void }

/** Edit the Constitution. */
export function ConstitutionEditor({ league, franchises, book, data, onClose, onReview }: EditorProps) {
  const [source, setSource] = useState<ConstitutionSource>(() => data.commish?.source ?? emptySource());
  const tl = useMemo(() => templateLeagueOf(league, franchises.length), [league, franchises.length]);
  const template = useMemo(() => buildTemplate(book, tl, source.answers), [book, tl, source.answers]);
  const merged = useMemo(() => mergeArticles(template, source), [template, source]);
  const stale = data.commish?.stale ?? [];
  const staleIds = new Set(stale.map((s) => s.id));
  const [sel, setSel] = useState<string>(() => merged[0]?.id ?? "league");
  // One column (a phone, a narrow window): the article opens under the list, so bring it into view.
  const artRef = useRef<HTMLDivElement>(null);
  const showArticle = (id: string) => {
    setSel(id); setDraft(null); setAdding(null);
    if (window.matchMedia("(max-width: 1100px)").matches) requestAnimationFrame(() => artRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const [draft, setDraft] = useState<{ id: string; title: string; body: string } | null>(null);
  const [adding, setAdding] = useState<{ title: string; body: string } | null>(null);
  const [summary, setSummary] = useState("");
  const [preview, setPreview] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [checking, setChecking] = useState(false);
  const pub = usePublish(league.id, data);
  const check = useRuleCheck(league.id);
  const ai = siteHasAi();
  const a = merged.find((x) => x.id === sel) ?? merged[0];
  const version = data.current?.version ?? null;
  const published = data.fromSettings ? data.articles : null;
  const lines = articleChanges(published, merged);
  const handWritten = !data.fromSettings && !!data.current;
  const live = merged.filter((x) => x.n != null);
  // Rule Check reads the commissioner's own words: the articles rewritten or added, not removed.
  const own: OwnArticle[] = live.filter((x) => x.status === "edited" || x.status === "added");
  const openFindings = own.reduce((n, x) => n + check.open(x).length, 0);
  const unchecked = ai ? own.filter((x) => !check.checked(x)) : [];

  const set = (next: Partial<ConstitutionSource>) => setSource((s) => ({ ...s, ...next }));
  const setAnswer = (k: AnswerKey, v: unknown) => set({ answers: { ...source.answers, [k]: v } as ConstitutionAnswers });
  const saveEdit = () => {
    if (!draft || !draft.body.trim()) return;
    if (a.src === "added") set({ added: source.added.map((x) => (x.id === draft.id ? { ...x, title: draft.title.trim() || x.title, body: draft.body.trim() } : x)) });
    else {
      const edits = { ...source.edits };
      if (draft.body.trim() === a.template.trim()) delete edits[draft.id]; else edits[draft.id] = draft.body.trim();
      set({ edits });
    }
    // Rule Check reads the new words each time they are saved.
    if (a.src === "added" || draft.body.trim() !== a.template.trim()) void check.run({ id: a.id, n: a.n, title: draft.title.trim() || a.title, body: draft.body.trim() });
    setDraft(null);
  };
  /** "Use the Settings' Wording": the finding's words changed to agree, in the article's own words. */
  const takeWording = (id: string, f: RuleFinding) => {
    const x = merged.find((m) => m.id === id);
    if (!x) return;
    const body = withWording(x.body, f);
    if (x.src === "added") set({ added: source.added.map((m) => (m.id === id ? { ...m, body } : m)) });
    else set({ edits: { ...source.edits, [id]: body } });
    void check.run({ id, n: x.n, title: x.title, body });
  };
  const putBack = () => { const edits = { ...source.edits }; delete edits[a.id]; set({ edits }); };
  const remove = () => set({ removed: [...source.removed, a.id] });
  const restore = () => set({ removed: source.removed.filter((id) => id !== a.id) });
  const addOwn = (title: string, body: string) => {
    const id = newId();
    set({ added: [...source.added, { id, title: title.trim(), body: body.trim() }] });
    setAdding(null);
    setSel(id);
    void check.run({ id, n: null, title: title.trim(), body: body.trim() });
  };
  const addArticle = () => { if (adding && adding.title.trim() && adding.body.trim()) addOwn(adding.title, adding.body); };
  /** Publishing reads every own article first ("Check and Publish"); what it finds is shown, and a second press publishes. */
  const publishNow = () => pub.publish(applyStaleChoices(source, stale, {}), summary);
  const onPublish = async () => {
    if (unchecked.length && !checking) {
      setChecking(true);
      const found = (await Promise.all(unchecked.map((x) => check.run(x)))).flat();
      setChecking(false);
      if (found.length === 0) await publishNow();
      return;
    }
    await publishNow();
  };
  const publishLabel = checking ? "Checking" : unchecked.length ? `Check and Publish Version ${(version ?? 0) + 1}` : openFindings ? "Publish Anyway" : undefined;
  const publishWarn = openFindings ? `Rule Check found ${openFindings === 1 ? "1 place" : `${openFindings} places`} your words disagree with League Settings. Fix them, or publish anyway and the articles go out as written.` : null;
  const srcText = (x: MergedArticle) => x.src === "settings"
    ? `Written from League Settings › ${x.from}. When that setting changes, this article is rewritten and you approve the new words.`
    : x.src === "answers" ? "The standard wording, shaped by your answers." : "Your own article, under Added by the Commissioner.";

  if (pasting) {
    return (
      <ConstitutionPaste league={league} version={version} template={mergeArticles(template, { ...emptySource(), answers: source.answers })} answers={source.answers}
        busy={pub.busy} done={pub.done?.version ?? null} onSave={(src, sum) => pub.publish(src, sum)} onClose={onClose} />
    );
  }

  return (
    <div className="cn cn-page">
      <div className="toprow">
        <div>
          <div className="crumb"><button type="button" onClick={onClose}>Rules</button> › Constitution</div>
          <h1 className="ptitle">Edit the Constitution</h1>
          <div className="psub">Written from your League Settings. Change the words of any article, answer how the league runs, or write your own rules. When a setting changes, the articles it touches are rewritten and you approve the new words before they go live.</div>
        </div>
        <div className="btnrow">
          {ai && <button type="button" className="btn btn-ghost" onClick={() => { setPasting(true); window.scrollTo({ top: 0 }); }}>Paste a Constitution</button>}
          <button type="button" className="btn btn-ghost" onClick={() => setPreview((v) => !v)}>{preview ? "Back to Editing" : "Preview as a Manager"}</button>
        </div>
      </div>

      {stale.length > 0 && <StaleBanner count={stale.length} version={version} onReview={onReview} />}

      {preview ? (
        <div className="panel"><div className="panel-b"><ArticleList leagueName={league.name} versionLine={`Version ${(version ?? 0) + 1}, not published · ${live.length} articles`} articles={live} /></div></div>
      ) : (
        <div className="ed">
          <div className="panel">
            <div className="panel-h"><div className="panel-t">Articles</div><div className="panel-s">{live.length} articles{source.removed.length ? `, ${source.removed.length} removed` : ""}</div></div>
            <div className="toc">
              {CHAPTERS.map((c, ci) => {
                const rows = merged.filter((x) => x.chapter === c);
                if (!rows.length) return null;
                return (
                  <div key={c}>
                    <div className={`toc-grp${ci === 0 ? " first" : ""}`}>{CHAPTER_TITLES[c]}</div>
                    {rows.map((x) => (
                      <button key={x.id} type="button" className={`toc-row${x.id === a.id ? " on" : ""}${x.n == null ? " gone" : ""}`} onClick={() => showArticle(x.id)}>
                        <div className="toc-n">{x.n ?? ""}</div>
                        <div className="toc-t">{x.title}</div>
                        <div className="toc-chips">
                          {(staleIds.has(x.id) || check.open(x).length > 0) && <span className="chip chip-stale">Check</span>}
                          {(x.status === "edited" || x.status === "added" || x.status === "removed") && <span className={`chip ${CHIP[x.status]}`}>{STATUS_LABELS[x.status]}</span>}
                        </div>
                      </button>
                    ))}
                  </div>
                );
              })}
              <div className="toc-add"><button type="button" className="btn btn-ghost btn-sm" onClick={() => { setAdding({ title: "", body: "" }); setDraft(null); }}>Add an Article</button></div>
            </div>
          </div>

          <div className="ed-col" ref={artRef} style={{ scrollMarginTop: 72 }}>
            {ai && <WriteRulePanel leagueId={league.id} articleN={(id) => merged.find((m) => m.id === id)?.n ?? null} onAdd={addOwn}
              onEditFirst={(title, body) => { setAdding({ title, body }); setDraft(null); }} onGo={showArticle} />}
            {adding ? (
              <div className="panel">
                <div className="panel-h" style={{ display: "block" }}>
                  <div className="art-t">Add an Article</div>
                  <div className="art-src">Your own article goes at the end, under Added by the Commissioner. Rule Check reads it when you add it.</div>
                </div>
                <div className="panel-b" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                  <div><label className="lbl" htmlFor="cn-nt">Title</label><input id="cn-nt" className="inp" maxLength={80} value={adding.title} onChange={(e) => setAdding({ ...adding, title: e.target.value })} placeholder="Example: Draft Day" /></div>
                  <div><label className="lbl" htmlFor="cn-nb">Words</label><textarea id="cn-nb" className="ta" maxLength={4000} value={adding.body} onChange={(e) => setAdding({ ...adding, body: e.target.value })} placeholder="Write the rule the way you would explain it to a new manager." /></div>
                </div>
                <div className="art-acts">
                  <button type="button" className="btn btn-sm" disabled={!adding.title.trim() || !adding.body.trim()} onClick={addArticle}>Add Article</button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAdding(null)}>Cancel</button>
                </div>
              </div>
            ) : a && (
              <div className="panel">
                <div className="panel-h" style={{ display: "block" }}>
                  <div className="art-h"><div className="art-n">{a.n != null ? `Article ${a.n}` : "Removed"}</div><span className={`chip ${CHIP[a.status]}`}>{STATUS_LABELS[a.status]}</span>{staleIds.has(a.id) && <span className="chip chip-stale">Out of Date</span>}</div>
                  <div className="art-t" style={{ marginTop: 6 }}>{a.title}</div>
                  <div className="art-src">{srcText(a)}</div>
                </div>
                <div className="panel-b">
                  {!draft && <ArticleFindings leagueId={league.id} article={a} check={check} onWording={takeWording} />}
                  {a.qs.length > 0 && a.n != null && (
                    <div className="qs">
                      <div className="qs-h">Your Answers</div>
                      {ANSWER_QUESTIONS.filter((q) => a.qs.includes(q.key)).map((q) => (
                        <div key={q.key} className="q">
                          <div className="q-l">{q.label}</div>
                          <div className="seg">{q.options.map((o) => <button key={String(o.value)} type="button" className={source.answers[q.key] === o.value ? "on" : ""} onClick={() => setAnswer(q.key, o.value)}>{o.label}</button>)}</div>
                        </div>
                      ))}
                    </div>
                  )}
                  {draft ? (
                    <>
                      {a.src === "added" && <div style={{ marginBottom: 12 }}><label className="lbl" htmlFor="cn-et">Title</label><input id="cn-et" className="inp" maxLength={80} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></div>}
                      <label className="lbl" htmlFor="cn-ed">The Article's Words</label>
                      <textarea id="cn-ed" className="ta" style={{ minHeight: 260 }} maxLength={4000} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
                    </>
                  ) : (
                    <ArticleBody body={a.body} labels={a.src === "settings" && a.status !== "edited"} skip={league.name} className={`art-body${a.n == null ? " gone" : ""}`} />
                  )}
                  {!draft && a.status === "edited" && <div className="note" style={{ marginTop: 14 }}><div className="note-t">Your Words</div>Your words stay until you put the template back. Rule Check reads them each time you save, and when a setting behind this article changes, you are asked which words to keep.</div>}
                  {!draft && a.status === "edited" && a.qs.length > 0 && <div className="warn" style={{ marginTop: 14 }}>You rewrote this article, so changing an answer above does not change your words. Put the template back to use the answer's wording.</div>}
                </div>
                <div className="art-acts">
                  {draft ? (
                    <>
                      <button type="button" className="btn btn-sm" disabled={!draft.body.trim()} onClick={saveEdit}>Save Words</button>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDraft(null)}>Cancel</button>
                    </>
                  ) : a.n == null ? (
                    <>
                      <button type="button" className="btn btn-sm" onClick={restore}>Put It Back</button>
                      <div className="muted" style={{ alignSelf: "center", fontSize: 12.5 }}>A removed article is left out of the constitution and takes no number.</div>
                    </>
                  ) : (
                    <>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDraft({ id: a.id, title: a.title, body: a.body })}>Edit the Words</button>
                      {a.status === "edited" && <button type="button" className="btn btn-ghost btn-sm" onClick={putBack}>Put Back the Template Words</button>}
                      <button type="button" className="btn btn-danger btn-sm" onClick={remove}>Remove This Article</button>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="ed-col">
            {ai && <RuleCheckPanel leagueId={league.id} own={own} check={check} onWording={takeWording} />}
            <PublishPanel
              version={version} lines={pub.done ? [] : lines} summary={summary} setSummary={setSummary} busy={pub.busy}
              note={handWritten ? `Replaces version ${version}, written by hand. It stays in the history.` : null}
              blocked={staleOpen(stale, {}).length ? `Pick what ${staleOpen(stale, {}).join(" and ")} should say first: Review the Changed Articles.` : null}
              done={pub.done?.version ?? null} chatLine={pub.done?.line ?? ""}
              onPublish={onPublish} label={publishLabel} warn={publishWarn}
            />
            <SigningPanel on={pub.sign} onToggle={pub.toggleSign} onPrint={() => printConstitution(league.name, `Version ${(version ?? 0) + 1}, not published`, live)} />
          </div>
        </div>
      )}
    </div>
  );
}

function StaleBanner({ count, version, onReview }: { count: number; version: number | null; onReview: () => void }) {
  return (
    <div className="banner">
      <div>
        <div className="banner-t">You changed League Settings. {count} article{count === 1 ? "" : "s"} of the constitution no longer match{count === 1 ? "es" : ""}.</div>
        <div className="banner-s">Only you see this. Managers keep reading version {version} until you publish.</div>
      </div>
      <button type="button" className="btn btn-sm" onClick={onReview}>Review the {count === 1 ? "Article" : `${count} Articles`}</button>
    </div>
  );
}

/** The banner on the Rules tab, for the commissioner only, when settings changed since the last version. */
export function ConstitutionStaleBanner({ data, onReview }: { data: ConstitutionData | undefined; onReview: () => void }) {
  const n = data?.commish?.stale.length ?? 0;
  if (!n) return null;
  return <div className="cn">{StaleBanner({ count: n, version: data!.current?.version ?? null, onReview })}</div>;
}

const STALE_HEAD: Record<StaleArticle["kind"], string> = { changed: "Out of Date", conflict: "Out of Date", new: "New Article", gone: "No Longer in Settings" };

/** Settings changed, check the new words. */
export function ConstitutionReview({ league, data, onClose }: { league: any; data: ConstitutionData; onClose: () => void }) {
  const stale = data.commish?.stale ?? [];
  const [picks, setPicks] = useState<Record<string, StaleChoice | undefined>>({});
  const [summary, setSummary] = useState("");
  const pub = usePublish(league.id, data);
  const version = data.current?.version ?? null;
  const numOf = new Map((data.articles ?? []).map((x) => [x.id, x.n]));
  const open = staleOpen(stale, picks);
  const lines = stale.map((s) => `${numOf.get(s.id) ? `Article ${numOf.get(s.id)}, ` : ""}${s.title}: ${s.kind === "gone" ? "removed, its setting is off" : s.kind === "new" ? "added from League Settings" : "new words"}`);
  const pick = (id: string, v: StaleChoice) => setPicks((p) => ({ ...p, [id]: v }));
  const choice = (s: StaleArticle) => picks[s.id] ?? staleDefault(s);
  const source = data.commish?.source ?? emptySource();
  const unchanged = (data.articles?.length ?? 0) - stale.filter((s) => s.kind !== "new").length;

  return (
    <div className="cn cn-page">
      {pub.done ? (
        <div className="done"><div className="done-t">The constitution matches League Settings again.</div>Version {pub.done.version} is live and every manager is asked to read it.</div>
      ) : stale.length > 0 && (
        <div className="banner">
          <div>
            <div className="banner-t">You changed League Settings. {stale.length} article{stale.length === 1 ? "" : "s"} of the constitution no longer match{stale.length === 1 ? "es" : ""}.</div>
            <div className="banner-s">Only you see this. Managers keep reading version {version} until you publish.</div>
          </div>
        </div>
      )}
      <div className="ed" style={{ gridTemplateColumns: "minmax(0, 1fr) 340px" }}>
        <div className="ed-col">
          <div className="panel">
            <div className="panel-h" style={{ display: "block" }}>
              <div className="crumb"><button type="button" onClick={onClose}>Rules</button> › Constitution</div>
              <div className="art-t" style={{ marginTop: 6 }}>Settings Changed: Check the New Words</div>
              <div className="art-src">Each article below was written from a setting that has changed since version {version}.</div>
            </div>
          </div>
          {stale.map((s) => {
            const n = numOf.get(s.id);
            const c = choice(s);
            const editing = c != null && typeof c === "object";
            return (
              <div key={s.id} className="panel">
                <div className="panel-h" style={{ display: "block" }}>
                  <div className="art-h">{n != null && <div className="art-n">Article {n}</div>}<span className={`chip ${s.kind === "conflict" ? "chip-edited" : "chip-settings"}`}>{s.kind === "conflict" ? "Edited" : "From Settings"}</span><span className="chip chip-stale">{STALE_HEAD[s.kind]}</span></div>
                  <div className="art-t" style={{ marginTop: 6 }}>{s.title}</div>
                  <div className="art-src">{s.kind === "changed" ? "Rewritten from the new settings. Removed words are struck through, new words are marked." : s.kind === "new" ? `League Settings › ${s.from} now has rules for this. It goes in as a new article unless you leave it out.` : s.kind === "gone" ? "League Settings no longer have this. It comes out of the constitution." : `You rewrote this article, so it was not changed for you. League Settings › ${s.from} changed since.`}</div>
                </div>
                <div className="panel-b" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                  {s.kind === "conflict" && <div className="conf"><div className="conf-t">You rewrote this article, so it was not changed for you, and the settings behind it changed.</div>Pick what the article should say.</div>}
                  {s.kind === "changed" && (
                    <div className="sbs">
                      <div className="sbs-col"><div className="sbs-h">Version {version}</div><Diff a={s.before} b={s.after} side="before" /></div>
                      <div className="sbs-col"><div className="sbs-h">New Words</div><Diff a={s.before} b={s.after} side="after" /></div>
                    </div>
                  )}
                  {s.kind === "conflict" && (
                    <div className="sbs">
                      <div className="sbs-col"><div className="sbs-h">Your Words, Version {version}</div>{s.mine}</div>
                      <div className="sbs-col">
                        <div className="sbs-h">{editing ? "Edit Your Words" : c === "update" ? "The Template's New Words" : c === "keep" ? "Your Words, Kept" : "Pick an Option"}</div>
                        {editing ? <textarea className="ta" style={{ minHeight: 150 }} aria-label="Edit your words" value={(c as { edit: string }).edit} onChange={(e) => pick(s.id, { edit: e.target.value })} />
                          : c === "update" ? <Diff a={s.mine ?? ""} b={s.after} side="after" /> : c === "keep" ? s.mine : <span className="muted">Pick an option below to see what the article would say.</span>}
                      </div>
                    </div>
                  )}
                  {(s.kind === "new" || s.kind === "gone") && <div className="art-body">{s.kind === "new" ? s.after : s.before}</div>}
                  {s.kind !== "gone" && (
                    <div style={{ display: "grid", gridTemplateColumns: `repeat(${s.kind === "conflict" ? 3 : 2}, minmax(0, 1fr))`, gap: 8 }}>
                      {s.kind === "changed" && <>
                        <Opt on={c === "update"} label="Use the New Words" desc="The article matches League Settings again." onPick={() => pick(s.id, "update")} />
                        <Opt on={c === "keep"} label={`Keep Version ${version}'s Words`} desc="They become your own words and no longer match the settings." onPick={() => pick(s.id, "keep")} />
                      </>}
                      {s.kind === "new" && <>
                        <Opt on={c === "update"} label="Add It" desc="Written from League Settings, like the others." onPick={() => pick(s.id, "update")} />
                        <Opt on={c === "keep"} label="Leave It Out" desc="You can add it back from the editor." onPick={() => pick(s.id, "keep")} />
                      </>}
                      {s.kind === "conflict" && <>
                        <Opt on={c === "update"} label="Use the Template's Words" desc="Matches League Settings, and updates itself next time." onPick={() => pick(s.id, "update")} />
                        <Opt on={c === "keep"} label="Keep My Words" desc="They stay as you wrote them." onPick={() => pick(s.id, "keep")} />
                        <Opt on={editing} label="Edit My Words" desc="Start from your words and fix them." onPick={() => pick(s.id, { edit: s.mine ?? "" })} />
                      </>}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          {stale.length > 0 && unchanged > 0 && <div className="note">The other {unchanged} article{unchanged === 1 ? "" : "s"} did not change and stay as they are in version {version}.</div>}
        </div>
        <div className="ed-col">
          <PublishPanel
            version={version} lines={pub.done ? [] : lines} note="Nothing reaches managers until you publish. League Settings already run on the new values." summary={summary} setSummary={setSummary} busy={pub.busy}
            blocked={open.length ? `Pick what ${open.join(" and ")} should say first.` : null}
            done={pub.done?.version ?? null} chatLine={pub.done?.line ?? ""}
            onPublish={() => pub.publish(applyStaleChoices(source, stale, picks), summary)}
          />
          {pub.done && <button type="button" className="btn btn-ghost" onClick={onClose}>Back to the Rules Tab</button>}
        </div>
      </div>
    </div>
  );
}

/** A rule line reads "Label: the rule." (constitutionTemplate rowLine): the label is bold, each line its own row. */
const LABEL_LINE = /^([A-Z][A-Za-z0-9 ()%'/,.-]{0,48}): (.+)$/;
export function ArticleBody({ body, className, labels, skip }: { body: string; className: string; labels: boolean; skip: string }) {
  return (
    <div className={className}>
      {body.split("\n").map((line, i) => {
        const m = labels && !line.startsWith(skip) ? LABEL_LINE.exec(line) : null;
        return <div key={i} className={line.trim() ? "art-line" : "art-gap"}>{m ? <><b>{m[1]}:</b> {m[2]}</> : line}</div>;
      })}
    </div>
  );
}

/** The articles as a manager reads them: chapters, numbered articles, and where a settings article comes from. */
export function ArticleList({ leagueName, versionLine, articles, compactHead }: { leagueName: string; versionLine: string; articles: { id: string; n: number | null; title: string; chapter: ChapterKey; src: string; from: string; body: string; status?: string }[]; compactHead?: React.ReactNode }) {
  const live = articles.filter((x) => x.n != null);
  return (
    <div className="rd-main">
      <div className="rd-head">
        <div className="rd-lname">{leagueName} Constitution</div>
        <div className="rd-lsub">{versionLine}</div>
        {compactHead}
      </div>
      {CHAPTERS.map((c) => {
        const rows = live.filter((x) => x.chapter === c);
        if (!rows.length) return null;
        return (
          <div key={c} style={{ display: "flex", flexDirection: "column", gap: 26 }}>
            <div className="rd-chap">{CHAPTER_TITLES[c]}</div>
            {rows.map((x) => (
              <div key={x.id} className="rd-art" id={`cn-a-${x.n}`}>
                <div className="rd-art-t"><div className="rd-art-n">{x.n}.</div><div>{x.title}</div></div>
                <ArticleBody body={x.body} labels={x.src === "settings" && x.status !== "edited"} skip={leagueName} className="rd-art-b" />
                {x.src === "settings" && <div className="rd-art-f">From League Settings › {x.from}</div>}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

export { day as constitutionDay };
