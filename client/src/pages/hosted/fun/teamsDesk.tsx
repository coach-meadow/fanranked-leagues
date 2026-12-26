/**
 * League History's Teams view on the desktop: Finish Dots, a dot for every season at the place
 * the team finished, with the average marked, beside its titles, record and win pct. Current teams and former managers
 * sit on a switch, and Sort holds every column the old table sorted by. The Franchise Card (./franchiseDesk) has the
 * runner-up and playoff counts. The phone draws ./TeamsHistory from the same read.
 */
import { useState, type ReactNode } from "react";
import {
  DEFAULT_FRANCHISE_SORT, finishScale, franchiseCoverageText, franchiseSortDir, franchiseSpanText, sortFranchises,
  type FranchiseRow, type FranchiseSort, type FranchiseSortKey,
} from "@shared/hosted/franchiseHistory";
import { EmptyState, FOCUS, LoadError } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { COLUMNS, TeamNamesInfo, cellText, changedNames } from "./franchiseParts";
import { DeskLink, DeskSelect, DeskTeam, type TeamLogo } from "./historyDesk";
import { useHistoryTeams } from "./historyQueries";
import { Segmented } from "./leagueFrame";
import { ordinal, RECORD_LEGEND } from "./numbers";
import { historyTeamKey, useIntent } from "./prefetch";
import { CardRowsSkeleton } from "./Skeletons";

const GRID = "grid grid-cols-[220px_minmax(0,1fr)_64px_50px_118px_62px_64px] items-center gap-3 px-5";
/** The first season's dot sits on the line and a repeat sits above it, closer together the more there are. */
const DOT_STEP = 9, STACK = 20;

/** One team's finishes on the shared line from first place to last. */
function Dots({ row, last }: { row: FranchiseRow; last: number }) {
  const at = (place: number) => `${((place - 0.5) / last) * 100}%`;
  const byPlace = new Map<number, number[]>();
  for (const f of [...(row.finishes ?? [])].reverse()) byPlace.set(f.place, [...(byPlace.get(f.place) ?? []), f.season]);
  const places = Array.from(byPlace.entries()).sort((a, b) => a[0] - b[0]);
  const words = places.map(([p, years]) => `${ordinal(p)} in ${years.join(", ")}`).join("; ");
  return (
    <span role="img" aria-label={words ? `Finishes: ${words}` : "No finishes in the books"} className="relative block h-[34px]">
      <i aria-hidden className="absolute inset-x-0 top-1/2 h-px bg-border" />
      {places.flatMap(([p, years]) => years.map((y, i) => (
        <i key={y} title={`${y}: ${ordinal(p)}`} className={`absolute top-1/2 h-[13px] w-[13px] rounded-full border-[1.5px] border-background ${p === 1 ? "bg-primary" : p <= 3 ? "bg-[color:var(--brand-pale)]" : "bg-[#9FB0C6] dark:bg-[#64789A]"}`}
          style={{ left: at(p), transform: `translate(-50%, calc(-50% - ${i * Math.min(DOT_STEP, STACK / Math.max(1, years.length - 1))}px))` }} />
      )))}
      {row.avg != null && <i aria-hidden className="absolute top-[3px] h-7 w-0.5 bg-secondary dark:bg-foreground" style={{ left: at(row.avg) }} />}
    </span>
  );
}

export function TeamsDesk({ leagueId, myFranchiseId, flogo, onTeam, onCard, foot }: {
  leagueId: string; myFranchiseId: string | null; flogo: TeamLogo; onTeam?: (fid: string) => void; onCard: (key: string) => void; foot?: ReactNode;
}) {
  const q = useHistoryTeams(leagueId);
  const intent = useIntent();
  const [sort, setSort] = useState<FranchiseSort>(DEFAULT_FRANCHISE_SORT);
  const [who, setWho] = useState<"current" | "former">("current");
  const d = q.data;
  const shell = (body: ReactNode) => <Card><CardHead title="All-Time Standings" />{body}</Card>;
  if (q.isLoading) return shell(<CardRowsSkeleton pad="px-5" rows={6} label="Loading the league's teams" />);
  if (!d) return shell(<LoadError pad="px-5" error={q.error} retry={() => q.refetch()} />);
  if (!d.on || !d.coverage.seasons) return shell(<><EmptyState title="No Seasons Yet" line="Teams fill in once a season is in the books." />{foot}</>);

  const former = who === "former" && d.former.length > 0;
  const rows = sortFranchises(former ? d.former : d.teams, sort);
  // Both lists share one line, so a team's dots never move when the switch does.
  const last = finishScale([...d.teams, ...d.former]);
  const coverage = franchiseCoverageText(d.coverage);
  const by = (key: FranchiseSortKey) => setSort({ key, dir: franchiseSortDir(key) });
  const head = (key: FranchiseSortKey, label: string, cls = "text-right") => {
    const on = sort.key === key;
    return (
      <span className={cls}>
        <button type="button" aria-label={`Sort by ${label}`} aria-pressed={on} onClick={() => setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: franchiseSortDir(key) }))}
          className={`whitespace-nowrap hover:text-foreground ${on ? "text-foreground" : ""} ${FOCUS}`}>{label}</button>
      </span>
    );
  };
  return (
    <Card>
      <CardHead title="All-Time Standings"
        info={<>
          <span>A dot for every season, at the place the team finished. Green is a top-three finish. The line is the average.</span>
          {coverage && <span>{coverage}</span>}
          <span>{RECORD_LEGEND}</span>
        </>}
        right={<>
          {d.former.length > 0 && <Segmented label="Teams shown" items={[{ key: "current", label: "Current Teams" }, { key: "former", label: "Former Managers" }]} active={former ? "former" : "current"} onChange={setWho} />}
          <DeskSelect label="Sort" showLabel value={sort.key} onChange={(k) => by(k as FranchiseSortKey)} items={[["manager", "Manager"] as const, ...COLUMNS.map((c) => [c.key, c.label] as const)]} />
        </>} />
      <div className={`${GRID} border-b border-border bg-muted/60 py-[7px] text-[12px] font-semibold text-muted-foreground`}>
        <span>Team</span>
        <span aria-hidden className="relative block h-[18px]">
          {last != null && Array.from({ length: last }, (_, k) => <span key={k} className="absolute -translate-x-1/2 text-[11.5px]" style={{ left: `${((k + 0.5) / last) * 100}%` }}>{ordinal(k + 1)}</span>)}
        </span>
        {head("avg", "Average")}{head("titles", "Titles")}{head("record", "Record")}{head("pct", "Win Pct")}<span className="sr-only">History</span>
      </div>
      {rows.map((r) => {
        const mine = r.franchiseId != null && r.franchiseId === myFranchiseId;
        const manager = r.name !== r.teamName ? r.name : "";
        const span = franchiseSpanText(r).replace(/\.$/, "");
        const sub = r.franchiseId ? manager : <>{manager && <span className="block">{manager}</span>}<span className="whitespace-nowrap">{span}</span></>;
        return (
          <div key={r.key} className={`${GRID} border-b border-border/70 py-2.5 text-[13px] last:border-b-0 ${mine ? "bg-primary/10" : ""}`}>
            <span className="flex min-w-0 items-center gap-1">
              <DeskTeam id={r.franchiseId} name={r.teamName} flogo={flogo} size={30} me={mine} former={!r.franchiseId} sub={sub} onOpen={r.franchiseId && onTeam ? () => onTeam(r.franchiseId!) : undefined} />
              {/* The names a manager played under, once there is more than one. */}
              {changedNames(r) && <TeamNamesInfo row={r} />}
            </span>
            {r.seasons && last != null ? <Dots row={r} last={last} /> : <span className="text-muted-foreground">{r.seasons ? "" : "First season"}</span>}
            <b className="text-right font-semibold tabular-nums">{cellText(r, "avg")}</b>
            <b className="text-right font-semibold tabular-nums">{r.titles}</b>
            <span className="whitespace-nowrap text-right tabular-nums">{cellText(r, "record")}</span>
            <span className="text-right tabular-nums">{r.pct}</span>
            <span className="text-right"><DeskLink onClick={() => onCard(r.key)} aria-label={`History for ${r.name}`} {...intent(historyTeamKey(leagueId, r.key))}>History ›</DeskLink></span>
          </div>
        );
      })}
      {foot}
    </Card>
  );
}
