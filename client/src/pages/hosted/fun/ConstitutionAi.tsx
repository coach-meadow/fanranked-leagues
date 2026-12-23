/**
 * FanRanked AI on the constitution: Rule Check,
 * Write a Rule, the setting change a finding offers, and Paste a Constitution. The server reads the words against League
 * Settings (server/hosted/constitutionAi.ts) and only returns findings that quote real words; a setting changes only
 * through the Commissioner Assistant's preview and the commissioner's Confirm, as from the Ask box.
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { siteHasAi } from "@/lib/sitePages";
import { invalidateLeague } from "@/hooks/queries/leagues";
import { errMsg } from "./Sheet";
import { applyFindings, pastedSource, PASTE_MAX, type PartChoice, type ReadPart, type RuleFinding, type WrittenRule } from "@shared/hosted/constitutionAi";
import type { ConstitutionSource, MergedArticle } from "@shared/hosted/constitutionTemplate";
import "./constitutionStyles";
import { plural } from "@shared/hosted/ordinal";

const aiUrl = (leagueId: string, what: "check" | "write" | "paste") => `/api/hosted/leagues/${leagueId}/constitution/ai/${what}`;
const where = (f: Pick<RuleFinding, "articleTitle" | "label" | "now">) => `League Settings › ${f.articleTitle} › ${f.label}: ${f.now}`;

export function Opt({ on, label, desc, onPick }: { on: boolean; label: string; desc: string; onPick: () => void }) {
  return (
    <button type="button" className={`opt${on ? " on" : ""}`} onClick={onPick} aria-pressed={on}>
      <span className={`radio${on ? " on" : ""}`} />
      <span><span className="opt-l">{label}</span><span className="opt-d">{desc}</span></span>
    </button>
  );
}

// ── Rule Check ───────────────────────────────────────────────────────────────

/** One article's check: the words it read (a check of older words no longer counts) and what it found. */
interface Checked { body: string; findings: RuleFinding[]; busy: boolean; error: string | null }
/** An article in the commissioner's own words: rewritten or added, and not removed. */
export type OwnArticle = Pick<MergedArticle, "id" | "n" | "title" | "body">;

/** Rule Check's state for the editor: run it on articles, read what is still open, ignore a finding. */
export function useRuleCheck(leagueId: string) {
  const [checks, setChecks] = useState<Record<string, Checked>>({});
  const [ignored, setIgnored] = useState<Record<string, true>>({});
  const run = async (a: OwnArticle): Promise<RuleFinding[]> => {
    if (!siteHasAi()) return [];
    setChecks((c) => ({ ...c, [a.id]: { body: a.body, findings: c[a.id]?.findings ?? [], busy: true, error: null } }));
    try {
      const j: { findings: RuleFinding[] } = await apiRequest("POST", aiUrl(leagueId, "check"), { title: a.title, body: a.body }).then((r) => r.json());
      setChecks((c) => ({ ...c, [a.id]: { body: a.body, findings: j.findings, busy: false, error: null } }));
      return j.findings.filter((f) => !ignored[`${a.id}|${f.phrase}`]);
    } catch (e) {
      setChecks((c) => ({ ...c, [a.id]: { body: a.body, findings: [], busy: false, error: errMsg(e) } }));
      return [];
    }
  };
  /** The findings still open on an article as its words read now; none until it has been checked. */
  const open = (a: OwnArticle): RuleFinding[] => {
    const c = checks[a.id];
    return c && !c.busy && c.body === a.body ? c.findings.filter((f) => !ignored[`${a.id}|${f.phrase}`]) : [];
  };
  const checked = (a: OwnArticle) => { const c = checks[a.id]; return !!c && !c.busy && !c.error && c.body === a.body; };
  const busy = (a: OwnArticle) => !!checks[a.id]?.busy;
  const error = (a: OwnArticle) => (checks[a.id]?.body === a.body ? checks[a.id]?.error ?? null : null);
  const ignore = (id: string, phrase: string) => setIgnored((x) => ({ ...x, [`${id}|${phrase}`]: true }));
  return { run, open, checked, busy, error, ignore };
}
export type RuleCheck = ReturnType<typeof useRuleCheck>;

/** "Change the Setting to Match": the change drafted and previewed by the Commissioner Assistant; Confirm applies it. */
function SettingChange({ leagueId, finding, onDone, onCancel }: { leagueId: string; finding: Pick<RuleFinding, "label" | "now" | "phrase">; onDone: () => void; onCancel: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [state, setState] = useState<{ kind: "idle" } | { kind: "busy" } | { kind: "ready"; settings: Record<string, unknown>; changes: { label: string; before: string; after: string }[] } | { kind: "problem"; text: string }>({ kind: "idle" });
  const ask = async () => {
    setState({ kind: "busy" });
    try {
      const d = await apiRequest("POST", `/api/hosted/leagues/${leagueId}/settings-ask/draft`, { question: `Change ${finding.label} (now ${finding.now.replace(/\.$/, "")}) to match: ${finding.phrase}` }).then((r) => r.json());
      if (d.settings && !d.problem && d.changes?.length) setState({ kind: "ready", settings: d.settings, changes: d.changes });
      else setState({ kind: "problem", text: d.problem ?? "That could not be turned into a change. Change it in League Settings." });
    } catch (e) { setState({ kind: "problem", text: errMsg(e) }); }
  };
  const confirm = async (settings: Record<string, unknown>, changes: { label: string; after: string }[]) => {
    setState({ kind: "busy" });
    try {
      await apiRequest("POST", `/api/hosted/leagues/${leagueId}/assistant/settings/apply`, { settings });
      await invalidateLeague(qc, leagueId);
      qc.invalidateQueries({ queryKey: [`/api/hosted/leagues/${leagueId}/constitution`] });
      toast({ title: "Settings changed", description: changes.map((c) => `${c.label}: ${c.after}`).join(", ") });
      onDone();
    } catch (e) { setState({ kind: "problem", text: errMsg(e) }); }
  };
  if (state.kind === "idle") {
    return (
      <div className="btnrow">
        <button type="button" className="btn btn-sm" onClick={ask}>Draft the Change to {finding.label}</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>Cancel</button>
      </div>
    );
  }
  if (state.kind === "busy") return <div className="muted">Asking the Commissioner Assistant…</div>;
  if (state.kind === "problem") return <div className="warn" style={{ display: "flex", flexDirection: "column", gap: 8 }}><div>{state.text}</div><div className="btnrow"><button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>Close</button></div></div>;
  return (
    <>
      <div className="ai-preview"><div style={{ fontWeight: 700 }}>Commissioner Assistant Preview</div>{state.changes.map((c) => <div key={c.label}>{c.label}: {c.before} → {c.after}</div>)}<div className="muted" style={{ marginTop: 4 }}>The league runs on it as soon as you confirm, and the articles written from it are rewritten to match.</div></div>
      <div className="btnrow"><button type="button" className="btn btn-sm" onClick={() => confirm(state.settings, state.changes)}>Confirm the Change</button><button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>Cancel</button></div>
    </>
  );
}

/** A finding's three answers: the settings' wording, the setting changed to match, or ignore it. */
function FindingActions({ leagueId, articleId, f, check, onWording, stacked }: { leagueId: string; articleId: string; f: RuleFinding; check: RuleCheck; onWording: (articleId: string, f: RuleFinding) => void; stacked?: boolean }) {
  const [changing, setChanging] = useState(false);
  if (changing) return <SettingChange leagueId={leagueId} finding={f} onDone={() => check.ignore(articleId, f.phrase)} onCancel={() => setChanging(false)} />;
  return (
    <div className="btnrow" style={stacked ? { flexDirection: "column", alignItems: "stretch", gap: 6 } : undefined}>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => onWording(articleId, f)}>Use the Settings' Wording</button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setChanging(true)}>Change {f.label} to Match</button>
      <button type="button" className="linkbtn" onClick={() => check.ignore(articleId, f.phrase)}>Ignore</button>
    </div>
  );
}

/** On the article itself, above its words. */
export function ArticleFindings({ leagueId, article, check, onWording }: { leagueId: string; article: OwnArticle; check: RuleCheck; onWording: (articleId: string, f: RuleFinding) => void }) {
  const list = check.open(article);
  if (!list.length) return null;
  return (
    <div className="conf" style={{ marginBottom: 14, display: "flex", flexDirection: "column", gap: 10 }}>
      <div className="conf-t">Rule Check: this article disagrees with League Settings.</div>
      {list.map((f) => (
        <div key={f.phrase} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div>Your words: “{f.phrase}”. {where(f)}</div>
          <FindingActions leagueId={leagueId} articleId={article.id} f={f} check={check} onWording={onWording} />
        </div>
      ))}
    </div>
  );
}

/** The right column's Rule Check panel: run it, and every open finding across the commissioner's own articles. */
export function RuleCheckPanel({ leagueId, own, check, onWording }: { leagueId: string; own: OwnArticle[]; check: RuleCheck; onWording: (articleId: string, f: RuleFinding) => void }) {
  const unchecked = own.filter((a) => !check.checked(a) && !check.busy(a));
  const busy = own.filter((a) => check.busy(a));
  const open = own.flatMap((a) => check.open(a).map((f) => ({ a, f })));
  const errors = own.map((a) => check.error(a)).filter(Boolean);
  return (
    <div className="panel">
      <div className="panel-h"><div className="panel-t">Rule Check</div><div className="panel-s">The AI</div></div>
      <div className="panel-b" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="muted" style={{ fontSize: 12.5 }}>Reads the articles in your own words (rewritten or added) against League Settings. Articles written from settings always match.</div>
        {own.length === 0 && <div className="pub-none" style={{ margin: 0 }}>Nothing to check yet. Rewrite an article or add one, then it checks here.</div>}
        {unchecked.length > 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => unchecked.forEach((a) => void check.run(a))}>Run Rule Check on {plural(unchecked.length, "Article")}</button>}
        {busy.length > 0 && <div className="muted">Reading {plural(busy.length, "article")} against League Settings…</div>}
        {errors.length > 0 && <div className="warn">{errors[0]}</div>}
        {own.length > 0 && unchecked.length === 0 && busy.length === 0 && open.length === 0 && errors.length === 0 && (
          <div className="done"><div className="done-t">No problems.</div>Your words agree with League Settings. It checks again each time you save.</div>
        )}
        {open.length > 0 && (
          <>
            <div style={{ fontWeight: 700, fontSize: 13.5 }}>{plural(open.length, "place")} your words disagree with League Settings</div>
            {open.map(({ a, f }) => (
              <div key={`${a.id}|${f.phrase}`} className="ai-find">
                <div style={{ fontWeight: 700 }}>Article {a.n}, {a.title}</div>
                <div><span className="w-del" style={{ textDecoration: "none" }}>{f.phrase}</span></div>
                <div className="muted">{where(f)}</div>
                <FindingActions leagueId={leagueId} articleId={a.id} f={f} check={check} onWording={onWording} stacked />
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

/** "Use the Settings' Wording": the finding's phrase changed to its fix in the article's words. */
export const withWording = (body: string, f: RuleFinding) => applyFindings(body, [f]);

// ── Write a Rule ─────────────────────────────────────────────────────────────

const EXAMPLES = ["Last place buys the trophy and hosts the draft", "The commissioner approves every trade", "Dues are $50 a team", "No trades with a team that has quit"];

export function WriteRulePanel({ leagueId, articleN, onAdd, onEditFirst, onGo }: {
  leagueId: string; articleN: (id: string) => number | null;
  onAdd: (title: string, body: string) => void; onEditFirst: (title: string, body: string) => void; onGo: (id: string) => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<WrittenRule | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const discard = () => { setOut(null); setProblem(null); setChanging(false); };
  const write = async () => {
    setBusy(true); discard();
    try { setOut(await apiRequest("POST", aiUrl(leagueId, "write"), { text }).then((r) => r.json())); }
    catch (e) { setProblem(errMsg(e)); }
    finally { setBusy(false); }
  };
  return (
    <div className="panel">
      <div className="panel-h"><div className="panel-t">Write a Rule</div><div className="panel-s">The AI turns plain words into an article</div></div>
      <div className="panel-b" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <label className="lbl" htmlFor="cn-wr" style={{ margin: 0 }}>Say the rule the way you would tell a new manager. If it is something League Settings already control, you will be offered the setting instead, so the two never disagree.</label>
        <textarea id="cn-wr" className="ta" style={{ minHeight: 76 }} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Example: last place buys the trophy and hosts the draft" />
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
          <div className="muted" style={{ fontSize: 12.5 }}>Try:</div>
          {EXAMPLES.map((e) => <button key={e} type="button" className="chip chip-lock" style={{ border: 0, cursor: "pointer", minHeight: 28 }} onClick={() => { setText(e); discard(); }}>{e}</button>)}
        </div>
        <div className="btnrow">
          <button type="button" className="btn btn-sm" disabled={busy || !text.trim()} onClick={write}>Write It</button>
          {busy && <div className="muted">Reading your rule against League Settings…</div>}
        </div>
        {problem && <div className="warn">{problem}</div>}
        {out?.kind === "article" && (
          <div className="ai-card">
            <div className="art-h"><span className="chip chip-added">New Article</span><div className="muted" style={{ fontSize: 12.5 }}>Drafted from your words. Not a setting, so it goes under Added by the Commissioner.</div></div>
            <div className="art-t" style={{ fontSize: 22 }}>{out.title}</div>
            <div className="art-body" style={{ fontSize: 14 }}>{out.body}</div>
            <div className="btnrow">
              <button type="button" className="btn btn-sm" onClick={() => { onAdd(out.title, out.body); setText(""); discard(); }}>Add This Article</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => { onEditFirst(out.title, out.body); discard(); }}>Edit Before Adding</button>
              <button type="button" className="linkbtn" onClick={discard}>Discard</button>
            </div>
          </div>
        )}
        {out?.kind === "setting" && (
          <div className="warn" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div><div style={{ fontWeight: 700 }}>That is a league setting, and it says something else.</div>{where(out.finding)} Your rule says “{out.finding.phrase}”.</div>
            {changing
              ? <SettingChange leagueId={leagueId} finding={out.finding} onDone={() => { setText(""); discard(); }} onCancel={() => setChanging(false)} />
              : (
                <div className="btnrow">
                  <button type="button" className="btn btn-sm" onClick={() => setChanging(true)}>Change {out.finding.label} to Match</button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => { onEditFirst("", text.trim()); discard(); }}>Write It as an Article Anyway</button>
                  <button type="button" className="linkbtn" onClick={discard}>Discard</button>
                </div>
              )}
          </div>
        )}
        {out?.kind === "covered" && (
          <div className="done" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div><div className="done-t">League Settings already say that.</div>{out.label}: {out.now}{articleN(out.article) != null ? ` Article ${articleN(out.article)} covers it.` : ""}</div>
            <div className="btnrow">
              {articleN(out.article) != null && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { onGo(out.article); discard(); }}>Go to Article {articleN(out.article)}</button>}
              <button type="button" className="linkbtn" onClick={discard}>Discard</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Paste a Constitution ───────────────────────────────────────────

/** Paste a Constitution. Saving publishes the next version from the commissioner's choices. */
export function ConstitutionPaste({ league, version, template, answers, busy, done, onSave, onClose }: {
  league: { id: string; name: string }; version: number | null; template: MergedArticle[]; answers: ConstitutionSource["answers"];
  busy: boolean; done: number | null; onSave: (source: ConstitutionSource, summary: string) => void; onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [parts, setParts] = useState<ReadPart[] | null>(null);
  const [pick, setPick] = useState<Record<number, PartChoice | null>>({});
  const [skip, setSkip] = useState<Record<string, true>>({});
  const read = async () => {
    setReading(true); setProblem(null);
    try {
      const j: { parts: ReadPart[] } = await apiRequest("POST", aiUrl(league.id, "paste"), { text }).then((r) => r.json());
      setParts(j.parts); setSkip({});
      setPick(Object.fromEntries(j.parts.map((p, i) => [i, !p.article ? "own" : p.findings.length ? null : "template"])));
    } catch (e) { setProblem(errMsg(e)); }
    finally { setReading(false); }
  };
  const byId = (id: string | null) => (id ? template.find((a) => a.id === id) ?? null : null);
  const next = (version ?? 0) + 1;
  const covered = new Set((parts ?? []).map((p) => p.article).filter((x): x is string => !!x));
  const missing = template.filter((a) => a.src !== "added" && !covered.has(a.id));
  const kept = (parts ?? []).filter((_, i) => pick[i] !== "leave").length;
  const total = kept + missing.filter((m) => !skip[m.id]).length;
  const open = (parts ?? []).map((p, i) => ({ p, i })).filter(({ i }) => pick[i] == null || pick[i] === "setting");
  const head = (
    <div className="toprow">
      <div>
        <div className="crumb"><button type="button" onClick={onClose}>Rules</button> › Constitution › Paste a Constitution</div>
        <h1 className="ptitle">Bring In Your League's Constitution</h1>
        <div className="psub">Paste the rules your league already has, from a Google Doc, a Word file or another site. The AI splits them into articles, matches each one to the template, and checks every part against League Settings. Nothing is saved until you say so.</div>
      </div>
    </div>
  );
  if (!parts) {
    return (
      <div className="cn cn-page">
        {head}
        <div className="panel" style={{ maxWidth: 820 }}>
          <div className="panel-h"><div className="panel-t">Paste It</div><div className="panel-s">Up to {PASTE_MAX.toLocaleString("en-US")} characters</div></div>
          <div className="panel-b" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <label className="lbl" htmlFor="cn-paste" style={{ margin: 0 }}>Your league's rules</label>
            <textarea id="cn-paste" className="ta" style={{ minHeight: 320 }} maxLength={PASTE_MAX} value={text} onChange={(e) => setText(e.target.value)} />
            {problem && <div className="warn">{problem}</div>}
            <div className="btnrow">
              <button type="button" className="btn btn-sm" disabled={reading || !text.trim()} onClick={read}>Read It</button>
              {reading && <div className="muted">Splitting it into articles and checking each one against League Settings…</div>}
            </div>
          </div>
        </div>
      </div>
    );
  }
  const setting = open.find(({ i }) => pick[i] === "setting");
  return (
    <div className="cn cn-page">
      {head}
      <div className="ed ed-paste">
        <div className="ed-col">
          {parts.map((p, i) => {
            const t = byId(p.article);
            const c = pick[i] ?? null;
            const options: [PartChoice, string, string][] = !t
              ? [["own", "Add as My Own Article", "It goes under Added by the Commissioner, in your words."], ["leave", "Leave It Out", "It is not brought over."]]
              : p.findings.length
                ? [["template", "Use the Template Words", "Matches League Settings and updates itself when they change."],
                  ["fixed", "My Words, Fixed to Match", `Your words with ${p.findings.map((f) => `“${f.phrase}” changed to “${f.fix}”`).join(", ")}.`],
                  ["setting", "Change the Setting to Match", `${p.findings.map((f) => `${f.label}: ${f.now}`).join("; ")} Asks before it changes.`],
                  ["mine", "Keep My Words As They Are", "The article will disagree with League Settings."]]
                : [["template", "Use the Template Words", "Says the same thing, and updates itself when settings change."], ["mine", "Keep My Words", "Your wording stays."]];
            return (
              <div key={i} className="panel">
                <div className="panel-h" style={{ display: "block" }}>
                  <div className="art-h"><div className="art-n">Your Part {i + 1}</div><span className={`chip ${!t ? "chip-added" : p.findings.length ? "chip-stale" : "chip-answers"}`}>{!t ? "Your Own Rule" : p.findings.length ? "Disagrees With Settings" : "Agrees With Settings"}</span></div>
                  <div className="art-t" style={{ marginTop: 6 }}>{p.heading}</div>
                  <div className="art-src">{t ? `Matches Article ${t.n ?? ""}, ${t.title}${t.src === "settings" ? `, written from League Settings › ${t.from}` : ""}` : "No template article covers this. It is your league's own rule."}</div>
                </div>
                <div className="panel-b" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  {p.findings.length > 0 && <div className="conf"><div className="conf-t">Rule Check: this part disagrees with League Settings.</div>{p.findings.map((f) => <div key={f.phrase}>Your words: “{f.phrase}”. {where(f)}</div>)}</div>}
                  <div className="sbs" style={t ? undefined : { gridTemplateColumns: "minmax(0, 1fr)" }}>
                    <div className="sbs-col"><div className="sbs-h">Your Words</div><div style={{ whiteSpace: "pre-wrap" }}>{p.body}</div></div>
                    {t && <div className="sbs-col"><div className="sbs-h">Template Words, from {t.src === "settings" ? "League Settings" : "The Standard Answers"}</div><div style={{ whiteSpace: "pre-wrap" }}>{t.template}</div></div>}
                  </div>
                  <div className="opt-grid">{options.map(([k, l, d]) => <Opt key={k} on={c === k} label={l} desc={d} onPick={() => setPick({ ...pick, [i]: k })} />)}</div>
                  {c === "setting" && p.findings[0] && (
                    <SettingChange leagueId={league.id} finding={p.findings[0]} onDone={() => setPick({ ...pick, [i]: "template" })} onCancel={() => setPick({ ...pick, [i]: null })} />
                  )}
                </div>
              </div>
            );
          })}
          {missing.length > 0 && (
            <div className="panel">
              <div className="panel-h"><div className="panel-t">Not in Your Document</div><div className="panel-s">Template articles your rules do not cover</div></div>
              <div className="panel-b" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div className="muted" style={{ fontSize: 12.5 }}>Each one is written from League Settings or the standard answers. Leave any of them out.</div>
                {missing.map((m) => {
                  const on = !skip[m.id];
                  return <Opt key={m.id} on={on} label={m.title} desc={m.src === "settings" ? `From League Settings › ${m.from}` : "The standard answers"} onPick={() => { const k = { ...skip }; if (on) k[m.id] = true; else delete k[m.id]; setSkip(k); }} />;
                })}
              </div>
            </div>
          )}
        </div>
        <div className="ed-col">
          <div className="panel">
            <div className="panel-h"><div className="panel-t">{done ? "Saved" : "Before You Save"}</div><div className="panel-s">{league.name}</div></div>
            <div className="panel-b" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {done ? (
                <>
                  <div className="done"><div className="done-t">Version {done} is live: {plural(total, "article")}.</div>Every manager is asked to read it.</div>
                  <div className="btnrow"><button type="button" className="btn btn-sm" onClick={onClose}>Open the Rules Tab</button></div>
                </>
              ) : (
                <>
                  <div style={{ fontWeight: 600 }}>{plural(parts.length, "part")} read from your text</div>
                  <div className="muted" style={{ fontSize: 12.5 }}>Version {next} will have {plural(total, "article")}.{version ? ` Version ${version} stays in the history.` : ""}</div>
                  <div className="pub-list">
                    {[
                      `${parts.filter((p) => p.article && !p.findings.length).length} agree with League Settings`,
                      `${parts.filter((p) => p.findings.length).length} disagree with League Settings`,
                      `${parts.filter((p) => !p.article).length} your own rules, with no template article`,
                      `${missing.filter((m) => !skip[m.id]).length} template articles added that your document did not cover`,
                    ].map((t) => <div key={t} className="pub-li"><div className="pub-dot" /><div>{t}</div></div>)}
                  </div>
                  {open.length > 0 && <div className="warn">{setting ? `Confirm or cancel the setting change for Part ${setting.i + 1} first.` : `Pick what to do with ${open.map(({ p, i }) => `Part ${i + 1}, ${p.heading}`).join(" and ")} first.`}</div>}
                  <button type="button" className="btn" disabled={busy || open.length > 0} onClick={() => onSave(pastedSource(answers, parts, pick, skip), "Brought over from the league's own rules")}>{busy ? "Saving" : `Save as Version ${next}`}</button>
                  <button type="button" className="linkbtn" onClick={() => setParts(null)}>Back to the Pasted Text</button>
                </>
              )}
            </div>
          </div>
          <div className="note"><div className="note-t">Your Words or the Template's</div>An article in the template's words is rewritten for you when a setting changes. An article in your words stays as you wrote it, and Rule Check tells you when it stops matching.</div>
        </div>
      </div>
    </div>
  );
}
