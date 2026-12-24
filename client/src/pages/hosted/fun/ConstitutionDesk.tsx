/**
 * The constitution on the desktop Rules tab: the point of each article on one
 * line, opened to read it. A text that is not numbered articles reads as it was typed. Reading, signing, print, the
 * commissioner's edit and every earlier version work as they do on the phone (ConstitutionPanel.tsx).
 */
import { useState } from "react";
import { constitutionArticles, constitutionReadersLine, constitutionSignersLine } from "@shared/hosted/constitution";
import { FOCUS, SmallButton } from "./AppShell";
import { ArticleBody, printConstitution, type ConstitutionData } from "./ConstitutionEditor";
import { useConstitutionMarks } from "./constitutionMarks";
import { Card, CardHead } from "./DesktopShell";
import { FrameBand } from "./leagueFrame";
import { smallInputCls, when } from "./Sheet";

const day = (iso: string | null | undefined) => when(iso, { month: "short", day: "numeric", year: "numeric" });
const LINK = `font-semibold text-primary hover:underline ${FOCUS}`;

export function ConstitutionDesk({ data, leagueId, leagueName, isCommissioner, onEdit, onOpenEditor, onView }: {
  data: ConstitutionData; leagueId: string; leagueName: string; isCommissioner: boolean; onEdit: () => void; onOpenEditor?: () => void; onView: (version: number) => void;
}) {
  const marks = useConstitutionMarks(leagueId);
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const [history, setHistory] = useState(false);
  const cur = data.current;
  const written = data.fromSettings ? data.articles : null;
  const read = cur ? constitutionArticles(cur.body, written) : null;
  const all = read ? read.articles.map((a) => a.n) : [];
  const allOpen = all.length > 0 && all.every((n) => open.has(n));
  const toggle = (n: number) => setOpen((s) => { const next = new Set(s); if (!next.delete(n)) next.add(n); return next; });
  const sign = data.requireSign;
  const readers = sign ? constitutionSignersLine(data.signed, data.managers ?? 0, !!data.mySignature) : constitutionReadersLine(data.acks, data.readers, data.acked);
  // The one written from League Settings has an editor of its own; a typed one keeps its text sheet and may move over.
  const edit = isCommissioner && (written ? onOpenEditor : onEdit);
  const move = isCommissioner && !written && onOpenEditor && data.commish?.offered;
  const right = (
    <span className="flex flex-wrap items-center justify-end gap-x-3.5 gap-y-1.5 text-[12px]">
      {cur && <span className="text-muted-foreground">Version {cur.version}, {cur.byName ?? "Commissioner"}, {day(cur.at)}</span>}
      {cur && (sign ? data.managers : Math.max(data.readers, data.acks)) ? <b className="font-semibold tabular-nums">{readers.replace(" · ", ", ")}</b> : null}
      {move && <SmallButton variant="navy" size="xs" onClick={onOpenEditor}>Write It From League Settings</SmallButton>}
      {edit && <SmallButton variant="navy" size="xs" onClick={edit}>{cur ? "Edit" : "Write It"}</SmallButton>}
      {cur && !sign && !data.acked && <SmallButton size="xs" onClick={marks.ack}>I Have Read This</SmallButton>}
    </span>
  );
  return (
    <Card>
      <CardHead title="Constitution" right={right} info={cur ? <span>The league's written rules. Every change keeps a version.{cur.summary ? ` Version ${cur.version}: ${cur.summary}` : ""}</span> : undefined} />
      {!cur && <div className="px-5 py-3.5 text-[13px] text-muted-foreground">No constitution yet.{isCommissioner ? " Write the league's rules here; every change keeps a version." : ""}</div>}
      {cur && !read && <div className="max-w-[820px] whitespace-pre-wrap px-5 py-3.5 text-[13px] leading-relaxed">{cur.body}</div>}
      {read?.articles.map((a) => {
        const on = open.has(a.n);
        const source = written?.find((x) => x.n === a.n);
        // An article of one sentence is already all on its line.
        const more = a.body.replace(/[.!?]\s*$/, "") !== a.point;
        return (
          <div key={a.n} id={`cn-a-${a.n}`} className={`border-b border-border/70 ${on ? "bg-muted/40" : ""}`}>
            <button type="button" data-no-touch-target aria-expanded={on} disabled={!more} onClick={() => toggle(a.n)} className={`flex w-full items-baseline gap-3 px-5 py-2 text-left text-[13px] ${more ? "hover:bg-muted/40" : ""} ${FOCUS}`}>
              <span className="w-[22px] shrink-0 font-display text-[20px] leading-none text-primary">{a.n}</span>
              <span className="w-[230px] shrink-0">{a.title}</span>
              <b className="min-w-0 flex-1 text-right font-semibold">{on ? "" : a.point}</b>
              <span aria-hidden className="w-3 text-[11px] text-muted-foreground">{more ? (on ? "▴" : "▾") : ""}</span>
            </button>
            {on && (
              <div className="max-w-[860px] pb-3 pl-[54px] pr-11 text-[13px] leading-relaxed text-foreground/80">
                <ArticleBody body={a.body} labels={source?.src === "settings" && source.status !== "edited"} skip={leagueName} className="whitespace-pre-wrap" />
                {source?.src === "settings" && <div className="pt-1 text-[12px] text-muted-foreground">From League Settings › {source.from}</div>}
              </div>
            )}
          </div>
        );
      })}
      {cur && sign && (
        <div className="flex flex-wrap items-end gap-x-3 gap-y-2 border-b border-border/70 px-5 py-3 text-[13px]">
          {data.mySignature ? <span>Signed by {data.mySignature.first} {data.mySignature.last}, {day(data.mySignature.at)}.</span> : <>
            <span className="mr-auto self-center"><b className="block font-semibold">Sign Version {cur.version}</b><span className="text-[12px] text-muted-foreground">Required. Type your name as it should appear.</span></span>
            <label className="text-[12px] font-semibold">First Name<input className={`${smallInputCls} mt-1 block w-40 font-normal`} maxLength={40} autoComplete="given-name" value={marks.first} onChange={(e) => marks.setFirst(e.target.value)} /></label>
            <label className="text-[12px] font-semibold">Last Name<input className={`${smallInputCls} mt-1 block w-40 font-normal`} maxLength={40} autoComplete="family-name" value={marks.last} onChange={(e) => marks.setLast(e.target.value)} /></label>
            <SmallButton disabled={marks.busy || !marks.first.trim() || !marks.last.trim()} onClick={marks.signIt}>Sign Version {cur.version}</SmallButton>
          </>}
        </div>
      )}
      {cur && (all.length > 0 || written || data.history.length > 0) && (
        <div className="flex flex-wrap gap-x-5 gap-y-1 px-5 py-2.5 text-[12px]">
          {all.length > 0 && <button type="button" data-no-touch-target className={LINK} onClick={() => setOpen(new Set(allOpen ? [] : all))}>{allOpen ? "Close All" : "Read the Whole Thing"}</button>}
          {written && <button type="button" data-no-touch-target className={LINK} onClick={() => printConstitution(leagueName, `Version ${cur.version}, ${day(cur.at)}, ${written.length} articles`, written)}>Print or Save as PDF</button>}
          {data.history.length > 0 && <button type="button" data-no-touch-target aria-expanded={history} className={LINK} onClick={() => setHistory(!history)}>{history ? "Hide History" : "History"}</button>}
        </div>
      )}
      {history && <><FrameBand className="border-t">Earlier Versions</FrameBand>{data.history.map((h) => <div key={h.version} className="flex items-center justify-between gap-3 border-b border-border/70 px-5 py-2 text-[13px] last:border-b-0"><span>Version {h.version}, {day(h.at)}{h.summary ? `. ${h.summary}` : ""}</span><button type="button" data-no-touch-target className={LINK} onClick={() => onView(h.version)}>View</button></div>)}</>}
    </Card>
  );
}
