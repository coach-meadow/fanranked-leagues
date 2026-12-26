/**
 * League constitution with version history (dynasty build plan 7.2). The
 * current text with its version, who has read it, an I have read this
 * mark, the commissioner's edit sheet with a change summary, and the
 * history with a line diff. Rules tab of every league kind.
 */
import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { SmallButton, Section, BigButton, SheetActions } from "./AppShell";
import { Sheet, Field, inputCls, errMsg, when } from "./Sheet";
import { constitutionReadersLine, constitutionSignersLine } from "@shared/hosted/constitution";
import { useConstitutionMarks } from "./constitutionMarks";
import { ConstitutionDesk } from "./ConstitutionDesk";
import { ArticleList, printConstitution, type ConstitutionData } from "./ConstitutionEditor";

const day = (iso: string | null | undefined) => when(iso, { month: "short", day: "numeric", year: "numeric" });

/** The Rules tab's section shell (RulesTab.tsx). When given, the panel lays itself out the tab's way. */
export type SectionRender = (p: { title: string; desc?: ReactNode; note?: ReactNode; children: ReactNode }) => ReactNode;

export function ConstitutionPanel({ leagueId, leagueName, isCommissioner, compact = false, desk = false, section, onOpenEditor }: { leagueId: string; leagueName?: string; isCommissioner: boolean; compact?: boolean; /** The league page's navy frame: a card with a line per article. */ desk?: boolean; section?: SectionRender; onOpenEditor?: () => void }) {
  const key = `/api/hosted/leagues/${leagueId}/constitution`;
  const { data } = useQuery<any>({ queryKey: [key] });
  const qc = useQueryClient();
  const { toast } = useToast();
  const [editing, setEditing] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  const pad = compact ? "px-4" : "px-6";
  if (!data) return null;
  const cur = data.current;
  const ack = async () => { try { await apiRequest("POST", `${key}/ack`, {}); qc.invalidateQueries({ queryKey: [key] }); } catch (e) { toast({ title: "Not marked", description: errMsg(e), variant: "destructive" }); } };
  const body: string = cur?.body ?? "";
  const long = body.length > 1200;
  const sheets = (
    <>
      {editing && <EditSheet leagueId={leagueId} body={body} queryKey={key} onClose={() => setEditing(false)} />}
      {viewing != null && <VersionSheet leagueId={leagueId} version={viewing} onClose={() => setViewing(null)} />}
    </>
  );
  if (desk) {
    return (
      <>
        <ConstitutionDesk data={data as ConstitutionData} leagueId={leagueId} leagueName={leagueName ?? "League"} isCommissioner={isCommissioner} onEdit={() => setEditing(true)} onOpenEditor={onOpenEditor} onView={setViewing} />
        {sheets}
      </>
    );
  }
  // Written from League Settings: numbered articles, and a signature where the league asks for one.
  if (section && data.fromSettings && data.articles) {
    return (
      <>
        <ArticlesSection data={data as ConstitutionData} leagueId={leagueId} leagueName={leagueName ?? "League"} compact={compact} section={section} isCommissioner={isCommissioner} onOpenEditor={onOpenEditor} onView={setViewing} />
        {sheets}
      </>
    );
  }
  // A commissioner of a league the template covers can write it from League Settings; a written version stays in the history.
  const fromSettingsBtn = isCommissioner && onOpenEditor && data.commish?.offered
    ? <SmallButton variant={cur ? "outline" : undefined} onClick={onOpenEditor}>Write It From League Settings</SmallButton> : null;
  if (section) {
    // Rules tab layout. Desktop: version, readers and the buttons sit in the
    // section's left column, the text on the right. Phone: version in the title row, text, one full-width
    // button, readers and a History link under it.
    const readers = constitutionReadersLine(data.acks, data.readers, data.acked);
    const history: any[] = data.history ?? [];
    const editBtn = isCommissioner ? <SmallButton variant="outline" onClick={() => setEditing(true)}>{cur ? "Edit" : "Write It"}</SmallButton> : null;
    const text = cur
      ? <div className={`whitespace-pre-wrap text-[14px] leading-relaxed ${long && !showAll ? "max-h-72 overflow-hidden" : ""}`}>{body}</div>
      : <div className="text-[13px] text-muted-foreground">No constitution yet.{isCommissioner ? " Write the league's rules here; every change keeps a version." : ""}</div>;
    const more = long && <SmallButton variant="outline" onClick={() => setShowAll(!showAll)}>{showAll ? "Show Less" : "Read the Whole Thing"}</SmallButton>;
    if (compact) {
      return (
        <>
          {section({
            title: "Constitution",
            note: cur ? `Version ${cur.version} · ${day(cur.at)}` : undefined,
            children: (
              <div className="flex flex-col gap-2.5 border-t border-border pt-2.5">
                {text}
                <div className="flex flex-col gap-2 pt-1">
                  {more}
                  {cur && !data.acked && <BigButton onClick={ack}>I Have Read This</BigButton>}
                  {(editBtn || fromSettingsBtn) && <div className="flex flex-wrap gap-2">{editBtn}{fromSettingsBtn}</div>}
                </div>
                {cur && (
                  <div className="flex items-baseline justify-between gap-3 pt-1 text-[12px] text-muted-foreground">
                    <span>{readers}</span>
                    {history.length > 0 && <button type="button" onClick={() => setShowHistory((v) => !v)} className="font-semibold text-primary">History</button>}
                  </div>
                )}
                {showHistory && history.map((h) => <div key={h.version} className="flex items-center justify-between gap-2 border-t border-border/60 py-2 text-[12px]"><span>Version {h.version} · {day(h.at)}{h.summary ? ` · ${h.summary}` : ""}</span><button type="button" onClick={() => setViewing(h.version)} className="font-bold text-primary">View</button></div>)}
              </div>
            ),
          })}
          {sheets}
        </>
      );
    }
    return (
      <>
        {section({
          title: "Constitution",
          desc: (
            <div className="flex flex-col gap-3">
              <span>The league's written rules. Every change keeps a version.</span>
              {cur && (
                <div className="flex flex-col gap-2 text-[13px]">
                  <div className="flex flex-col gap-0.5"><span className="font-semibold text-foreground">Version {cur.version}</span><span>{cur.byName ?? "Commissioner"} · {day(cur.at)}{cur.summary ? ` · ${cur.summary}` : ""}</span></div>
                  {history.map((h) => <div key={h.version} className="flex items-baseline gap-2"><span>Version {h.version} · {day(h.at)}{h.summary ? ` · ${h.summary}` : ""}</span><button type="button" onClick={() => setViewing(h.version)} className="font-semibold text-primary">View</button></div>)}
                  <div className="pt-1">{readers}</div>
                </div>
              )}
              <div className="flex flex-wrap gap-2 pt-1">
                {cur && !data.acked && <SmallButton onClick={ack}>I Have Read This</SmallButton>}
                {editBtn}
                {fromSettingsBtn}
              </div>
            </div>
          ),
          children: (
            <div className="flex flex-col gap-3 px-3 pt-1">
              <div className="max-w-[680px]">{text}</div>
              {more && <div className="flex">{more}</div>}
            </div>
          ),
        })}
        {sheets}
      </>
    );
  }
  return (
    <>
      <Section label="Constitution" right={isCommissioner ? <SmallButton variant="outline" onClick={() => setEditing(true)}>{cur ? "Edit" : "Write It"}</SmallButton> : undefined} />
      {!cur && <div className={`${pad} py-3 text-[12px] text-muted-foreground`}>No constitution yet.{isCommissioner ? " Write the league's rules here; every change keeps a version." : ""}</div>}
      {cur && (
        <div className={`${pad} py-3 text-[13px]`}>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground"><span>Version {cur.version} · {cur.byName ?? "Commissioner"} · {when(cur.at)}{cur.summary ? ` · ${cur.summary}` : ""}</span><span>{data.acks} of {Math.max(data.readers, data.acks)} read{data.acked ? " · you have read it" : ""}</span></div>
          <div className={`mt-2 whitespace-pre-wrap leading-relaxed ${long && !showAll ? "max-h-72 overflow-hidden" : ""}`}>{body}</div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {long && <SmallButton variant="outline" onClick={() => setShowAll(!showAll)}>{showAll ? "Show Less" : "Read the Whole Thing"}</SmallButton>}
            {!data.acked && <SmallButton onClick={ack}>I Have Read This</SmallButton>}
          </div>
        </div>
      )}
      {data.history?.length > 0 && (
        <>
          <div className={`${pad} pb-1 pt-2 text-[11px] font-bold text-muted-foreground`}>Earlier Versions</div>
          {data.history.map((h: any) => <div key={h.version} className={`flex items-center justify-between gap-2 border-b border-border/70 ${pad} py-1.5 text-[12px]`}><span>Version {h.version} · {when(h.at)}{h.summary ? ` · ${h.summary}` : ""}</span><button type="button" onClick={() => setViewing(h.version)} className="font-bold text-primary">View</button></div>)}
        </>
      )}
      {editing && <EditSheet leagueId={leagueId} body={body} queryKey={key} onClose={() => setEditing(false)} />}
      {viewing != null && <VersionSheet leagueId={leagueId} version={viewing} onClose={() => setViewing(null)} />}
    </>
  );
}

function EditSheet({ leagueId, body: init, queryKey, onClose }: { leagueId: string; body: string; queryKey: string; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [body, setBody] = useState(init);
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { const r = await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/constitution`, { body, summary }); const j = await r.json(); toast({ title: `Version ${j.version} saved`, description: j.added != null ? `${j.added} lines added, ${j.removed} removed.` : undefined }); qc.invalidateQueries({ queryKey: [queryKey] }); onClose(); }
    catch (e) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <Sheet title="Edit the Constitution" onClose={onClose} wide>
      <Field label="Text" hint="Plain text. Blank lines separate sections."><textarea value={body} onChange={(e) => setBody(e.target.value)} rows={18} maxLength={20000} className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm leading-relaxed" /></Field>
      <div className="mt-2"><Field label="What changed (shown in the history)"><input value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={200} placeholder="Raised the roster to 28" className={inputCls} /></Field></div>
      <SheetActions>
        <BigButton variant="outline" onClick={onClose}>Cancel</BigButton>
        <BigButton onClick={save} disabled={busy || !body.trim() || body === init}>{busy ? "Saving" : "Save a New Version"}</BigButton>
      </SheetActions>
    </Sheet>
  );
}

/** One past version of the constitution, with its changes; a failed read says so instead of Loading for good. */
export function VersionSheet({ leagueId, version, onClose }: { leagueId: string; version: number; onClose: () => void }) {
  const { data, error } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/constitution/versions/${version}`] });
  return (
    <Sheet title={`Constitution, version ${version}`} onClose={onClose} wide>
      {!data ? <div className="py-3 text-[13px] text-muted-foreground">{error ? `This version did not load. ${errMsg(error)}` : "Loading."}</div> : (
        <>
          <div className="text-[11px] text-muted-foreground">{data.byName ?? "Commissioner"} · {when(data.at)}{data.summary ? ` · ${data.summary}` : ""}</div>
          {data.diff && (data.diff.added || data.diff.removed) ? (
            <div className="mt-2 rounded-md border border-border p-2 text-[12px]">
              <div className="font-semibold">Changes from version {version - 1}: {data.diff.added} added, {data.diff.removed} removed</div>
              {data.diff.changed.map((c: any, i: number) => <div key={i} className={`whitespace-pre-wrap ${c.kind === "+" ? "text-primary" : "text-destructive line-through"}`}>{c.kind} {c.line}</div>)}
            </div>
          ) : null}
          <div className="mt-2 max-h-[50dvh] overflow-y-auto whitespace-pre-wrap text-[13px] leading-relaxed">{data.body}</div>
        </>
      )}
    </Sheet>
  );
}

/**
 * The Rules tab's Constitution section for a constitution written from League Settings:
 * desktop = version, contents, who has signed or read it, the signature, print and history on the left, the articles on
 * the right; phone = the articles first, then the rest, no contents list.
 */
function ArticlesSection({ data, leagueId, leagueName, compact, section, isCommissioner, onOpenEditor, onView }: {
  data: ConstitutionData; leagueId: string; leagueName: string; compact: boolean; section: SectionRender; isCommissioner: boolean; onOpenEditor?: () => void; onView: (v: number) => void;
}) {
  const { first, setFirst, last, setLast, busy, ack, signIt } = useConstitutionMarks(leagueId);
  const cur = data.current!;
  const articles = data.articles ?? [];
  const sign = data.requireSign;
  const done = sign ? !!data.mySignature : data.acked;
  const line = sign ? constitutionSignersLine(data.signed, data.managers ?? 0, done) : constitutionReadersLine(data.acks, data.readers, data.acked);
  const versionLine = `Version ${cur.version} · ${day(cur.at)} · ${articles.length} articles`;
  const act = sign ? (
    data.mySignature
      ? <div className="signed">Signed by {data.mySignature.first} {data.mySignature.last}, {day(data.mySignature.at)}.</div>
      : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ fontWeight: 600, fontSize: 13.5 }}>Sign Version {cur.version}</div>
          <div className="muted" style={{ fontSize: 12.5 }}>Required. The commissioner asks every manager to sign. Type your name as it should appear.</div>
          <div className="sign-grid">
            <div><label className="lbl" htmlFor="cn-fn">First Name</label><input id="cn-fn" className="inp" maxLength={40} autoComplete="given-name" value={first} onChange={(e) => setFirst(e.target.value)} /></div>
            <div><label className="lbl" htmlFor="cn-ln">Last Name</label><input id="cn-ln" className="inp" maxLength={40} autoComplete="family-name" value={last} onChange={(e) => setLast(e.target.value)} /></div>
          </div>
          <button type="button" className="btn" disabled={busy || !first.trim() || !last.trim()} onClick={signIt}>Sign Version {cur.version}</button>
        </div>
      )
  ) : data.acked ? <div className="signed">You have read version {cur.version}.</div> : <button type="button" className="btn" onClick={ack}>I Have Read This</button>;
  const tools = (
    <>
      {isCommissioner && onOpenEditor && <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenEditor}>Edit the Constitution</button>}
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => printConstitution(leagueName, versionLine, articles)}>Print or Save as PDF</button>
    </>
  );
  const history = data.history.length > 0 && (
    <div className="hist">
      <div style={{ fontWeight: 600 }}>History</div>
      {data.history.map((h) => <div key={h.version} className="muted">Version {h.version} · {day(h.at)}{h.summary ? ` · ${h.summary}` : ""} <button type="button" className="linkbtn" onClick={() => onView(h.version)}>View</button></div>)}
    </div>
  );
  if (compact) {
    return (
      <>
        {section({
          title: "Constitution",
          note: `Version ${cur.version} · ${day(cur.at)}`,
          children: (
            <div className="cn flex flex-col gap-5 border-t border-border pt-3">
              <ArticleList leagueName={leagueName} versionLine={versionLine} articles={articles} compactHead={(
                <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 12 }}>
                  <div className="readers">{line}</div>
                  {!done && <div className="muted" style={{ fontSize: 12.5 }}>{sign ? `The commissioner asks you to sign. Sign at the end, after Article ${articles.length}.` : `Mark it read at the end, after Article ${articles.length}.`}</div>}
                </div>
              )} />
              <div className="rd-side">
                <div className="readers">{line}</div>
                {act}
                {tools}
                {history}
              </div>
            </div>
          ),
        })}
      </>
    );
  }
  return (
    <>
      {section({
        title: "Constitution",
        desc: (
          <div className="cn rd-side" style={{ marginTop: 6 }}>
            <div className="rd-ver"><div className="rd-ver-b">Version {cur.version}</div><div>{cur.byName ?? "Commissioner"} · {day(cur.at)}{cur.summary ? ` · ${cur.summary}` : ""}</div></div>
            <div className="rd-toc">{articles.map((x) => <a key={x.id} href={`#cn-a-${x.n}`}><div className="rd-toc-n">{x.n}</div><div>{x.title}</div></a>)}</div>
            <div className="readers">{line}</div>
            {act}
            {tools}
            {history}
          </div>
        ),
        children: <div className="cn px-3 pt-1"><ArticleList leagueName={leagueName} versionLine={versionLine} articles={articles} /></div>,
      })}
    </>
  );
}
