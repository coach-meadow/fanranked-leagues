/** Data Sources: everything the site connects to on one page, with what each is for and what could replace it. */
import { Fragment, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, Redirect } from "wouter";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/use-auth";
import { FRAME_CARD, FRAME_CELL, FRAME_HEAD, FRAME_PAD, FRAME_TH } from "@/pages/hosted/fun/leagueFrame";
import { otherChoices, SITE_SOURCES, SOURCE_GROUPS, SOURCE_STATE_LABEL, type SiteSource, type SourceNow } from "@shared/hosted/siteSources";
import type { SetupView } from "@shared/hosted/siteSetup";
import { HEALTH_PATH } from "../admin/siteAdmin";
import { whenText } from "../admin/healthWords";
import { Page } from "../Page";
import { readSetup, readSources } from "./api";
import { linkClass, Problem } from "./parts";
import { ProjectionsForm } from "./ProjectionsForm";
import { canOpen } from "./rules";

const TITLE = "Data Sources";
const HERE = "here";
const HEADS = ["Source", "What It Powers", "In Use", "Status", "Other Choices"];

const TH = `border-b py-2 text-[12px] font-bold ${FRAME_TH.navy}`;

/** Where a source is changed, once whoever is looking can change it. "here": a form under its row. */
function changeHref({ change }: SiteSource, view: SetupView): string | null {
  // A spreadsheet's names are matched to the loaded players.
  if (change === "projections") return view.you === "admin" && view.steps.some((s) => s.id === "players" && s.done) ? HERE : null;
  if (change === "health") return view.you === "admin" ? HEALTH_PATH : null;
  return change && canOpen(change, view) ? `/setup?step=${change}` : null;
}

function State({ now }: { now: SourceNow }) {
  return (
    <>
      <span className={now.state === "problem" ? "font-semibold text-destructive" : undefined}>{SOURCE_STATE_LABEL[now.state]}</span>
      {now.at && <span className="block text-muted-foreground">{whenText(now.at, "")}</span>}
      {now.note && <span className="block break-words text-muted-foreground">{now.note}</span>}
    </>
  );
}

function Sources({ sources, view, now }: { sources: readonly SiteSource[]; view: SetupView; now: Record<string, SourceNow> }) {
  const rows = sources.map((s) => ({ s, is: now[s.id], href: changeHref(s, view), others: otherChoices(s, now[s.id].using).join(", ") }));
  const [open, setOpen] = useState(false);
  const change = (s: SiteSource, href: string | null) => href === HERE ? <button type="button" className={`${linkClass} -my-2.5`} aria-expanded={open} aria-label={`Change ${s.title}`} onClick={() => setOpen(!open)}>{open ? "Close" : "Change"}</button> : href && <Link href={href} className={linkClass} aria-label={`Change ${s.title}`}>Change</Link>;
  return (
    <>
      <table className="hidden w-full table-fixed text-left text-[13px] md:table">
        <colgroup>{["21%", "25%", "17%", "15%", "14%", "8%"].map((width, i) => <col key={i} style={{ width }} />)}</colgroup>
        <thead><tr>{HEADS.map((h, i) => <th key={h} scope="col" className={`${TH} pr-4 ${i ? "" : FRAME_CELL.navy.first}`}>{h}</th>)}<th className={TH}><span className="sr-only">Change</span></th></tr></thead>
        <tbody>{rows.map(({ s, is, href, others }) => (
          <Fragment key={s.id}>
          <tr className="border-b border-border/70 align-top last:border-b-0">
            <td className={`py-3 pr-4 font-semibold ${FRAME_CELL.navy.first}`}>{s.title}</td>
            <td className="py-3 pr-4 text-muted-foreground">{s.powers}</td>
            <td className="py-3 pr-4">{is.using ?? "None"}</td>
            <td className="py-3 pr-4"><State now={is} /></td>
            <td className="py-3 pr-4 text-muted-foreground">{others || "None"}</td>
            <td className={`py-3 text-right ${FRAME_CELL.navy.last}`}>{change(s, href)}</td>
          </tr>
          {open && href === HERE && <tr className="border-b border-border/70"><td colSpan={6} className={`pb-5 ${FRAME_PAD.navy}`}><ProjectionsForm has={is.at != null || is.note != null} /></td></tr>}
          </Fragment>
        ))}</tbody>
      </table>
      <ul className="divide-y divide-border/70 text-sm md:hidden">{rows.map(({ s, is, href, others }) => (
        <li key={s.id} className={`py-3.5 ${FRAME_PAD.navy}`}>
          <div className="flex items-center justify-between gap-3 text-base"><span className="font-semibold">{s.title}</span>{change(s, href)}</div>
          <p className="text-muted-foreground">{s.powers}</p>
          <dl className="mt-2 grid grid-cols-[104px_minmax(0,1fr)] gap-y-1">
            <dt className="text-muted-foreground">In Use</dt><dd>{is.using ?? "None"}</dd>
            <dt className="text-muted-foreground">Status</dt><dd><State now={is} /></dd>
            {others && <><dt className="text-muted-foreground">Other Choices</dt><dd>{others}</dd></>}
          </dl>
          {open && href === HERE && <ProjectionsForm has={is.at != null || is.note != null} />}
        </li>
      ))}</ul>
    </>
  );
}

export default function SourcesPage() {
  const { user, isLoading } = useAuth();
  const who = user?.id ?? null;
  const setup = useQuery({ queryKey: ["/api/setup", who], queryFn: readSetup, enabled: !isLoading, staleTime: 0 });
  const view = setup.data, may = view !== undefined && view.you !== "stranger";
  const sources = useQuery({ queryKey: ["/api/setup/sources", who], queryFn: readSources, enabled: may, staleTime: 0, refetchInterval: 60_000 });
  // Setup asks for the one-time code or a sign-in.
  if (view && !may) return <Redirect to="/setup" replace />;
  const error = setup.error ?? sources.error;
  return (
    <Page title={TITLE} noIndex wide league>
      <Link href="/setup" className={`mb-5 mt-2 inline-block ${linkClass}`}>Back to setup</Link>
      {error && !sources.data ? <Problem>{error.message}</Problem> : !view || !sources.data ? <Skeleton className="h-96 w-full" /> : SOURCE_GROUPS.map((g) => (
        <section key={g.id} className={FRAME_CARD.navy}>
          <div className={`flex items-center ${FRAME_HEAD.navy}`}><h2 className="font-display text-[24px] leading-none">{g.title}</h2></div>
          <Sources sources={SITE_SOURCES.filter((s) => s.group === g.id)} view={view} now={sources.data} />
        </section>
      ))}
    </Page>
  );
}
