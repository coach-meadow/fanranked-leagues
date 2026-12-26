/**
 * The Franchise Card on the desktop, in place of the Teams list: the team over one strip of its
 * eight totals, then Season by Season (the table, the finish line or the record bars) and Head to Head (every meeting,
 * the rival table, or who is ahead) in the main column, with Trophy Counts and the team's trades at the side. The phone's
 * card is ./TeamsHistory; both draw the same reads, and every count, total and sentence comes from
 * shared/hosted/franchiseHistory.ts.
 */
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight } from "lucide-react";
import { errStatus } from "@/lib/errMsg";
import {
  SEASON_AWARD_CHIP, currentTitleNote, franchiseNote, franchiseSpanText, headToHeadNote, meetingScore, meetingText, rivalMargin, rivalPctText, rivalTotalsText, seasonFinishText, seasonResultOf, trophyCounts, wltText,
  type FranchiseCardResponse, type FranchiseSeasonLine, type RivalLine,
} from "@shared/hosted/franchiseHistory";
import type { PairMeeting } from "@shared/hosted/recordBook";
import type { SeasonAwardsResponse } from "@shared/hosted/seasonAwards";
import { seasonPctText } from "@shared/hosted/seasonStandings";
import { SEASON_SOURCE_SHORT } from "@shared/hosted/seasonView";
import { DEFAULT_VALUE_MODE, tradeBalanceText, tradeHistoryView, tradeVerdict } from "@shared/hosted/tradeHistoryWalk";
import { EmptyState, FOCUS, LoadError } from "./AppShell";
import { buildingQuery } from "./buildingQuery";
import { Card, CardHead, DeskTable } from "./DesktopShell";
import { COLUMNS, TeamNamesInfo, TOTALS, cellText, changedNames, type TradeRead, type TrophyRead } from "./franchiseParts";
import { DeskCircle, DeskLink, DeskSelect, DeskTeam, ShowAllRow, useShowAll, type TeamLogo } from "./historyDesk";
import { useHistoryTeam, useHistoryTeams } from "./historyQueries";
import { titleCase } from "@shared/hosted/titleCase";
import { ShareCardButton } from "./InviteSheet";
import { InfoPop, LeagueFrameProvider, MY_ROW, Segmented } from "./leagueFrame";
import { fmtSignedDollarTenths, ordinal, RECORD_LEGEND } from "./numbers";
import { awardsKey, historyTeamKey, tradeHistoryKey, trophiesKey, trophyCardPath, useIntent } from "./prefetch";
import { CardRowsSkeleton } from "./Skeletons";
import { fmtTradeDate, NET_CLASS } from "./tradeMove";

interface Go { onTeam?: (fid: string) => void; /** Another team's card. */ onRival: (key: string) => void; onSeason: (season: number) => void; onMeeting: (season: number, week: number) => void }

const NOTE = "px-5 py-3.5 text-[13px] text-muted-foreground";
const topThree = (place: number | null) => place != null && place <= 3;

// ── The header ──────────────────────────────────────────────────────────────

function Header({ c, leagueId, flogo, onTeam, onBack, onRival, titleNote }: { c: FranchiseCardResponse; leagueId: string; flogo: TeamLogo; onBack: () => void; titleNote: string | null } & Pick<Go, "onTeam" | "onRival">) {
  const list = useHistoryTeams(leagueId).data;
  const t = c.team, fid = t.franchiseId;
  const notes = [franchiseNote(t), titleNote].filter((x): x is string => !!x);
  const choices = [...(list?.teams ?? []), ...(list?.former ?? [])];
  const items = (choices.some((x) => x.key === t.key) ? choices : [t, ...choices]).map((x) => [x.key, x.franchiseId || x.name === x.teamName ? x.teamName : `${x.teamName} (${x.name})`] as const);
  const span = t.seasons ? franchiseSpanText(t).replace(/\.$/, "") : "First season";
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-3">
        <span className="flex min-w-0 items-center gap-3">
          <DeskCircle id={fid} name={t.teamName} flogo={flogo} size={44} former={!fid} />
          <span className="min-w-0">
            <span className="flex items-center gap-2">
              <h2 className="font-display text-[28px] leading-none text-secondary [overflow-wrap:anywhere] dark:text-foreground">
                {fid && onTeam ? <button type="button" onClick={() => onTeam(fid)} className={`text-left hover:underline ${FOCUS}`}>{t.teamName}</button> : t.teamName}
              </h2>
              {changedNames(t) && <TeamNamesInfo row={t} />}
              {notes.length > 0 && <InfoPop label="What the totals count">{notes.map((n) => <span key={n}>{n}</span>)}</InfoPop>}
            </span>
            <span className="mt-0.5 block text-[12px] text-muted-foreground">{t.name !== t.teamName ? `${t.name} · ${span}` : span}</span>
          </span>
        </span>
        <span className="flex flex-wrap items-center gap-2.5 text-[12.5px]">
          <DeskLink onClick={onBack}>All Teams</DeskLink>
          <DeskSelect label="Team" showLabel value={t.key} onChange={onRival} items={items} />
          {fid && <ShareCardButton leagueId={leagueId} path={trophyCardPath(leagueId, fid)} label="Share the Card" className="bg-background" />}
        </span>
      </div>
      <div className="flex border-t border-border">
        {TOTALS.map((k) => (
          <div key={k} className="flex-auto border-l border-border/70 px-4 py-3 first:border-l-0 first:pl-5">
            <div className="font-display text-[27px] leading-none tabular-nums text-secondary dark:text-foreground">{cellText(t, k)}</div>
            <div className="mt-1 whitespace-nowrap text-[12px] text-muted-foreground">{COLUMNS.find((x) => x.key === k)!.label}</div>
          </div>
        ))}
      </div>
    </Card>
  );
}

// ── Season by Season ────────────────────────────────────────────────────────

const SEASON_VIEWS = [{ key: "table", label: "Season Table" }, { key: "line", label: "Finish Line" }, { key: "bars", label: "Record Bars" }] as const;

const LW = 720, LH = 270, TOP = 26, PLOT = LH - 76;

/** Every finish as a line, first place at the top; the win pct under each year. */
function FinishLine({ seasons }: { seasons: readonly FranchiseSeasonLine[] }) {
  const l = seasons.filter((s) => s.place != null).sort((a, b) => a.season - b.season);
  if (!l.length) return <div className={NOTE}>No finishes are known yet.</div>;
  const first = l[0].season, last = l[l.length - 1].season;
  const worst = Math.max(2, ...l.map((s) => Math.max(s.teams, s.place!)));
  const x = (y: number) => (last === first ? LW / 2 : 48 + ((y - first) * (LW - 84)) / (last - first));
  const Y = (p: number) => TOP + ((p - 1) * PLOT) / (worst - 1);
  const marks = Array.from(new Set([1, ...[4, 8, 12, 16, 20].filter((n) => n < worst - 1), worst]));
  const years = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const byYear = new Map(l.map((s) => [s.season, s] as const));
  return (
    <div className="px-5 py-4">
      <svg viewBox={`0 0 ${LW} ${LH}`} role="img" aria-label={`Finish by season: ${l.map((s) => `${s.season} ${ordinal(s.place!)}`).join(", ")}`} className="block h-auto w-full text-[12px]">
        {marks.map((g) => <g key={g}><line x1={36} x2={LW - 14} y1={Y(g)} y2={Y(g)} className="stroke-border" /><text x={30} y={Y(g) + 4} textAnchor="end" className="fill-muted-foreground">{ordinal(g)}</text></g>)}
        <polyline points={l.map((s) => `${x(s.season)},${Y(s.place!)}`).join(" ")} fill="none" strokeWidth={2.5} className="stroke-secondary dark:stroke-[#8FA3C2]" />
        {l.map((s) => <circle key={s.season} cx={x(s.season)} cy={Y(s.place!)} r={6} strokeWidth={2} className={`stroke-background ${topThree(s.place) ? "fill-primary" : "fill-secondary dark:fill-[#8FA3C2]"}`} />)}
        {l.map((s) => <text key={s.season} x={x(s.season)} y={Y(s.place!) - 11} textAnchor="middle" strokeWidth={4} paintOrder="stroke" className="fill-foreground stroke-background font-bold">{ordinal(s.place!)}</text>)}
        {years.map((y) => {
          const r = byYear.get(y)?.record;
          return <g key={y} className="fill-muted-foreground"><text x={x(y)} y={LH - 22} textAnchor="middle">{y}</text>{r && <text x={x(y)} y={LH - 5} textAnchor="middle" className="text-[11px]">{seasonPctText({ pct: null, wins: r.w, losses: r.l, ties: r.t })}</text>}</g>;
        })}
      </svg>
    </div>
  );
}

/** One season's wins, ties and losses as parts of a bar. */
function RecordBar({ r }: { r: NonNullable<FranchiseSeasonLine["record"]> }) {
  const part = (n: number, cls: string, label = "") => (n > 0 ? <i className={`flex items-center justify-center overflow-hidden not-italic ${cls}`} style={{ flex: `${n} 0 0` }}>{label}</i> : null);
  return (
    <span role="img" aria-label={`Record ${wltText(r)}`} className="flex h-[18px] overflow-hidden rounded-[4px] text-[11px] font-semibold tabular-nums text-white">
      {part(r.w, "bg-[color:var(--brand-ink)]", String(r.w))}{part(r.t, "bg-[#C3CBD6] dark:bg-[#5B6B84]")}{part(r.l, "bg-[#1C3155] dark:bg-[#3A5486]", String(r.l))}
    </span>
  );
}

function SeasonBySeason({ c, onSeason }: { c: FranchiseCardResponse } & Pick<Go, "onSeason">) {
  const [view, setView] = useState<(typeof SEASON_VIEWS)[number]["key"]>("table");
  const year = (l: FranchiseSeasonLine) => (l.opens
    ? <button type="button" onClick={() => onSeason(l.season)} className={`font-display text-[20px] leading-none tabular-nums text-primary hover:underline ${FOCUS}`}>{l.season}</button>
    : <span className="font-display text-[20px] leading-none tabular-nums">{l.season}</span>);
  const awards = (l: FranchiseSeasonLine) => l.awards.map((a) => SEASON_AWARD_CHIP[a]).join(", ");
  const record = (l: FranchiseSeasonLine) => (l.record ? wltText(l.record) : l.line ?? "-");
  const dash = <span className="text-muted-foreground">-</span>;
  const body = !c.seasons.length ? <div className={NOTE}>No seasons in the books yet.</div>
    : view === "line" ? <FinishLine seasons={c.seasons} />
    : view === "bars" ? c.seasons.map((l) => (
      <div key={l.season} className="flex items-center gap-3 border-b border-border/70 px-5 py-1.5 text-[13px] last:border-b-0">
        <span className="w-[46px] shrink-0">{year(l)}</span>
        <b className={`w-[40px] shrink-0 font-semibold tabular-nums ${topThree(l.place) ? "text-primary" : ""}`}>{l.place != null ? ordinal(l.place) : "-"}</b>
        <span className="min-w-0 flex-1">{l.record ? <RecordBar r={l.record} /> : <span className="text-muted-foreground">{l.line ?? "No record stored"}</span>}</span>
        <span className="w-[150px] shrink-0 text-right">{[seasonResultOf(l), awards(l)].filter(Boolean).join(", ")}</span>
      </div>
    ))
    : <DeskTable
        cols={[{ key: "season", label: "Season", width: "76px" }, { key: "team", label: "Team" }, { key: "finish", label: "Finish", align: "r" }, { key: "record", label: "Record", align: "r" }, { key: "result", label: "Result" }, { key: "awards", label: "Awards" }, { key: "source", label: "Source" }]}
        rows={c.seasons.map((l) => ({
          key: String(l.season), className: "[&>td]:!py-[7px]",
          cells: {
            season: year(l), team: <span className="block min-w-[120px] whitespace-normal font-semibold">{l.name}</span>, finish: <b className={`font-semibold ${topThree(l.place) ? "text-primary" : ""}`}>{seasonFinishText(l)}</b>,
            record: record(l), result: seasonResultOf(l) ?? dash, awards: l.awards.length ? <span className="whitespace-normal">{awards(l)}</span> : dash, source: <span className="text-muted-foreground">{l.source ? SEASON_SOURCE_SHORT[l.source] : "-"}</span>,
          },
        }))} />;
  return (
    <Card>
      <CardHead title="Season by Season" info={view === "line" ? <span>Finish and win pct each season. Green is a top-three finish.</span> : view === "bars" ? <span>Wins in green, ties in grey, losses in navy.</span> : undefined}
        right={c.seasons.length > 0 && <Segmented label="Season by Season view" items={[...SEASON_VIEWS]} active={view} onChange={setView} />} />
      {body}
    </Card>
  );
}

// ── Head to Head ────────────────────────────────────────────────────────────

const RIVAL_VIEWS = [{ key: "every", label: "Every Meeting" }, { key: "table", label: "Rival Table" }, { key: "ahead", label: "Ahead or Behind" }] as const;
/** The meetings a rival's row starts with. */
const MEETINGS = 12;

const whenOf = (m: PairMeeting, oneSeason: boolean) => `${m.season != null && !oneSeason ? `${m.season}, ` : ""}Week ${m.week}`;

function MeetingBox({ m, oneSeason, onMeeting }: { m: PairMeeting; oneSeason: boolean } & Pick<Go, "onMeeting">) {
  const edge = m.result === "W" ? "border-[color:var(--brand-ink)] dark:border-[color:var(--brand-pale)]" : m.result === "L" ? "border-[#C9372C] dark:border-[#E5796F]" : "border-[#C3CBD6] dark:border-[#5B6B84]";
  const cls = `inline-block rounded-md border border-l-4 bg-background px-2.5 py-1 text-left text-[11.5px] text-muted-foreground ${edge}`;
  const inner = <><b className="block font-display text-[19px] font-normal leading-tight tabular-nums text-secondary dark:text-foreground">{meetingScore(m)}</b><span>{whenOf(m, oneSeason)}{m.playoff ? ", playoffs" : ""}</span></>;
  return m.season != null
    ? <button type="button" aria-label={`${meetingText(m)}, ${meetingScore(m)}`} onClick={() => onMeeting(m.season!, m.week)} className={`${cls} hover:bg-muted ${FOCUS}`}>{inner}</button>
    : <span className={cls}>{inner}</span>;
}

function EveryMeeting({ r, who, oneSeason, onMeeting }: { r: RivalLine; who: ReactNode; oneSeason: boolean } & Pick<Go, "onMeeting">) {
  const s = useShowAll(r.meetings, MEETINGS);
  return (
    <div className="flex items-center gap-4 border-b border-border/70 px-5 py-2 text-[13px] last:border-b-0">
      <span className="w-[190px] shrink-0">{who}</span>
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
        {/* The newest ones, read left to right in the order they were played. */}
        {[...s.shown].reverse().map((m, i) => <MeetingBox key={i} m={m} oneSeason={oneSeason} onMeeting={onMeeting} />)}
        {s.more && <DeskLink onClick={s.toggle}>{s.all ? `Show ${MEETINGS}` : `Show all ${r.meetings.length}`}</DeskLink>}
      </span>
    </div>
  );
}

function HeadToHead({ c, leagueId, me, flogo, onTeam, onRival, onMeeting }: { c: FranchiseCardResponse; leagueId: string; me: string | null; flogo: TeamLogo } & Omit<Go, "onSeason">) {
  const [view, setView] = useState<(typeof RIVAL_VIEWS)[number]["key"]>("every");
  const [open, setOpen] = useState<string | null>(null);
  const intent = useIntent();
  if (!c.rivals.length) return <Card><CardHead title="Head to Head" /><div className={NOTE}>No stored games against another team yet.</div></Card>;
  const years = Array.from(new Set(c.rivals.flatMap((r) => r.meetings.map((m) => m.season))));
  const oneSeason = years.length === 1;
  const kinds = new Set(c.rivals.map((r) => r.totals?.kind));
  const points = kinds.has("points") && !kinds.has("categories");
  const unit = points ? "Points" : "Categories";
  const note = headToHeadNote(c.noGames);
  const team = (r: RivalLine, size: number, sub?: ReactNode) => {
    const mine = !!r.franchiseId && r.franchiseId === me;
    // A current rival's name opens the Team tab; the rival's own card is in the table and the Team menu.
    return <DeskTeam id={r.franchiseId} name={r.name} flogo={flogo} size={size} me={mine} sub={sub} former={!r.franchiseId} onOpen={r.franchiseId && onTeam ? () => onTeam(r.franchiseId!) : undefined} />;
  };
  const last = (r: RivalLine) => {
    if (!r.last) return "-";
    const words = `${whenOf(r.last, oneSeason)}, ${meetingScore(r.last)}`;
    return r.last.season != null ? <DeskLink onClick={() => onMeeting(r.last!.season!, r.last!.week)}>{words}</DeskLink> : words;
  };
  const top = Math.max(1, ...c.rivals.map((r) => Math.abs(rivalMargin(r))));
  const body = view === "every" ? [...c.rivals].sort((a, b) => rivalMargin(b) - rivalMargin(a)).map((r) => <EveryMeeting key={r.key} r={r} oneSeason={oneSeason} onMeeting={onMeeting} who={team(r, 26, rivalTotalsText(r) ?? wltText(r.record))} />)
    : view === "ahead" ? [...c.rivals].sort((a, b) => rivalMargin(b) - rivalMargin(a)).map((r) => {
      const d = rivalMargin(r), w = `${(Math.abs(d) / top) * 50}%`;
      return (
        <div key={r.key} className="flex items-center gap-3 border-b border-border/70 px-5 py-[7px] text-[13px] last:border-b-0">
          <span className="w-[180px] shrink-0">{team(r, 26)}</span>
          <span aria-hidden className="relative h-3 min-w-0 flex-1 rounded-[3px] bg-muted">
            <i className="absolute inset-y-0 left-1/2 w-px bg-[#C3CBD6] dark:bg-[#5B6B84]" />
            <i className={`absolute top-0 h-3 rounded-[2px] ${d >= 0 ? "bg-[color:var(--brand-ink)] dark:bg-[color:var(--brand-pale)]" : "bg-[#C9372C] dark:bg-[#E5796F]"}`} style={d >= 0 ? { left: "50%", width: w } : { right: "50%", width: w }} />
          </span>
          <b className={`w-[52px] shrink-0 text-right font-semibold tabular-nums ${d > 0 ? "text-success" : d < 0 ? "text-destructive" : ""}`}>{d > 0 ? `+${d}` : d}</b>
          <span className="w-[104px] shrink-0 whitespace-nowrap text-right tabular-nums">{rivalTotalsText(r) ?? wltText(r.record)}</span>
          <span className="w-[150px] shrink-0 text-right">{last(r)}</span>
        </div>
      );
    })
    : <DeskTable
        cols={[{ key: "rival", label: "Rival" }, { key: "weeks", label: "Weeks", align: "r" }, ...(c.rivals.some((r) => r.totals) ? [{ key: "cats", label: unit, align: "r" as const }] : []), { key: "pct", label: "Win Pct", align: "r" }, { key: "playoffs", label: "Playoffs", align: "r" }, { key: "last", label: "Last Meeting", align: "r" }, { key: "games", label: "Games", align: "r" }, { key: "card", label: "", align: "r", width: "44px" }]}
        rows={c.rivals.map((r) => ({
          key: r.key, className: `[&>td]:!py-[7px] ${r.franchiseId && r.franchiseId === me ? MY_ROW : ""}`,
          cells: {
            rival: team(r, 26), weeks: wltText(r.record), cats: <b className="font-semibold">{rivalTotalsText(r) ?? "-"}</b>, pct: rivalPctText(r), playoffs: wltText(r.playoff), last: last(r),
            games: <button type="button" aria-expanded={open === r.key} aria-label={`Every meeting with ${r.name}`} onClick={() => setOpen((k) => (k === r.key ? null : r.key))} className={`inline-flex items-center gap-1 font-semibold text-primary ${FOCUS}`}>{r.meetings.length}<ChevronDown className={`h-3.5 w-3.5 ${open === r.key ? "rotate-180" : ""}`} aria-hidden /></button>,
            card: r.card && <button type="button" aria-label={`History for ${r.name}`} {...intent(historyTeamKey(leagueId, r.key))} onClick={() => onRival(r.key)} className={`inline-flex h-7 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground ${FOCUS}`}><ChevronRight className="h-4 w-4" aria-hidden /></button>,
          },
          after: open === r.key ? <div className="flex flex-wrap gap-2 border-b border-border/70 bg-muted/40 px-5 py-2.5">{[...r.meetings].reverse().map((m, i) => <MeetingBox key={i} m={m} oneSeason={oneSeason} onMeeting={onMeeting} />)}</div> : undefined,
        }))} />;
  return (
    <Card>
      <CardHead title="Head to Head"
        info={<>
          {view === "every" ? <span>Green is a win, red is a loss, grey is a tie.</span> : null}
          {view === "ahead" ? <span>{`${unit} won less ${unit.toLowerCase()} lost against each rival.`}</span> : null}
          {oneSeason && years[0] != null && <span>{`Every stored game is from ${years[0]}.`}</span>}
          {note && <span>{note}</span>}
          <span>{RECORD_LEGEND}</span>
        </>}
        right={<Segmented label="Head to Head view" items={[...RIVAL_VIEWS]} active={view} onChange={setView} />} />
      {body}
    </Card>
  );
}

// ── The side ────────────────────────────────────────────────────────────────

function Trophies({ c, leagueId, trophies }: { c: FranchiseCardResponse; leagueId: string; trophies: TrophyRead | undefined }) {
  const fid = c.team.franchiseId;
  // This season's record comes with its awards; read only when this team holds one of them.
  const holds = !!trophies?.current.some((x) => x.key === "bestRecord" || x.key === "mostPoints");
  const awards = useQuery<SeasonAwardsResponse>({ queryKey: [awardsKey(leagueId)], enabled: holds });
  const line = awards.data?.season === trophies?.season ? awards.data?.standings.find((s) => s.franchiseId === fid)?.line ?? "" : "";
  const row = (key: string, n: number, label: string, sub: string) => (
    <div key={key} className="flex items-center gap-2.5 border-b border-border/70 py-2.5 text-[13px]">
      <b className={`w-10 shrink-0 font-display text-[30px] font-normal leading-none tabular-nums ${n ? "text-primary" : "text-muted-foreground"}`}>{n}</b>
      <span className="min-w-0 leading-snug"><b className="font-semibold">{label}</b><span className="block text-[12px] tabular-nums text-muted-foreground">{sub}</span></span>
    </div>
  );
  const weekly = trophies?.weekly ?? [];
  return (
    <Card>
      <CardHead title="Trophies" />
      {trophyCounts(c).map((x) => row(x.key, x.years.length, x.label, x.years.join(", ") || "None yet"))}
      {trophies && row("weekly", weekly.length, weekly.some((w) => /high score/.test(w.label)) ? "Weekly High Score" : "Team of the Week", weekly.map((w) => `Week\u00a0${w.week}`).join(", ") || `None in ${trophies.season}`)}
      {trophies?.current.map((x) => (
        <div key={x.key} className="flex items-baseline justify-between gap-3 border-b border-border/70 py-2.5 text-[13px]">
          <b className="font-semibold">{titleCase(x.label)}, {trophies.season}</b><span className="tabular-nums text-muted-foreground">{x.key === "bestRecord" ? line : x.key === "mostPoints" && awards.data?.season === trophies.season ? awards.data.mostPointsText : ""}</span>
        </div>
      ))}
    </Card>
  );
}

type TradeSide = TradeRead["trades"][number]["sides"][number];
/** The history sends each asset's name too (tradeMove TradeAsset); the balance math reads only its dollars. */
const nameOfAsset = (a: object) => (a as { name?: string }).name;
const TRADES = 6;

function Trades({ fid, trades, nameOf, onTrades }: { fid: string; trades: TradeRead; nameOf: (id: string) => string; onTrades: (fid: string) => void }) {
  const view = tradeHistoryView(trades.trades, { mode: DEFAULT_VALUE_MODE, season: "all", noPicks: false, team: fid });
  const s = useShowAll(view.all, TRADES);
  const balance = view.balances.find((b) => b.owner === fid);
  const names = (sides: TradeSide[]) => sides.flatMap((x) => (x.assets ?? []).map(nameOfAsset)).filter(Boolean).join(", ") || "Nothing";
  return (
    <Card>
      <CardHead title="Trade Balance" info={balance ? <><span>{tradeBalanceText(balance)}</span><span>Net is what the team got less what it sent, while on their roster.</span></> : undefined}
        right={balance && <span className="text-[12.5px]"><DeskLink onClick={() => onTrades(fid)}>See Them in Trades ›</DeskLink></span>} />
      {!view.all.length && <div className="py-3 text-[13px] text-muted-foreground">No trades yet</div>}
      {s.shown.map(({ t, lines }) => {
        const mine = t.sides.filter((x) => x.owner === fid), rest = t.sides.filter((x) => x.owner !== fid);
        const net = lines.find((l) => l.owner === fid)?.net ?? 0;
        // Two teams: what this side gave is what the other got. With more, only what each asset came from says who gave it.
        const gave = rest.map((x) => ({ ...x, assets: (x.assets ?? []).filter((a) => rest.length === 1 || a.from === fid) }));
        return (
          <div key={(t as { id?: string }).id ?? t.at} className="flex items-center gap-3 border-b border-border/70 py-2.5 text-[13px] leading-snug">
            <span className="min-w-0 flex-1">
              <span className="block text-[12px] text-muted-foreground">{fmtTradeDate(t.at)}, with {rest.map((x) => nameOf(x.owner)).join(" and ")}</span>
              <span className="block">Got <b className="font-semibold">{names(mine)}</b></span>
              <span className="block text-muted-foreground">Gave {names(gave)}</span>
            </span>
            {t.early ? <span className="shrink-0 text-[12px] text-muted-foreground">Too early</span> : <b className={`shrink-0 font-semibold tabular-nums ${NET_CLASS[tradeVerdict(net)]}`}>{fmtSignedDollarTenths(net)}</b>}
          </div>
        );
      })}
      <ShowAllRow s={s} n={TRADES} total={view.all.length} unit="trades" />
    </Card>
  );
}

// ── The card ────────────────────────────────────────────────────────────────

export function FranchiseDesk({ leagueId, teamKey, myFranchiseId, flogo, onBack, onTrades, ...go }: {
  leagueId: string; teamKey: string; myFranchiseId: string | null; flogo: TeamLogo; onBack: () => void; onTrades: (fid: string) => void;
} & Go) {
  const q = useHistoryTeam(leagueId, teamKey);
  const c = q.data;
  const fid = c?.team.franchiseId ?? null;
  const trophies = useQuery<TrophyRead>({ queryKey: [trophiesKey(leagueId, fid ?? "")], enabled: fid != null, staleTime: 300_000 });
  const trades = useQuery<TradeRead & { owners?: Record<string, { name: string }> }>({ queryKey: [tradeHistoryKey(leagueId)], enabled: fid != null, ...buildingQuery });
  if (!c) {
    const body = errStatus(q.error) === 404 ? <EmptyState title="Team Not Found" line="This team is not in the league's history." />
      : q.isLoading ? <CardRowsSkeleton pad="px-5" rows={6} label="Loading the team's history" /> : <LoadError pad="px-5" error={q.error} retry={() => q.refetch()} />;
    return <Card><CardHead title="Team History" right={<span className="text-[12.5px]"><DeskLink onClick={onBack}>All Teams</DeskLink></span>} />{body}</Card>;
  }
  const titleNote = fid && trophies.data?.current.some((x) => x.key === "champion") ? currentTitleNote(trophies.data.season) : null;
  const t = trades.data;
  return (
    <>
      <Header c={c} leagueId={leagueId} flogo={flogo} onBack={onBack} onTeam={go.onTeam} onRival={go.onRival} titleNote={titleNote} />
      <div className="grid gap-x-5 xl:grid-cols-[minmax(0,1fr)_340px] xl:items-start">
        <div className="min-w-0">
          <SeasonBySeason c={c} onSeason={go.onSeason} />
          <HeadToHead c={c} leagueId={leagueId} me={myFranchiseId} flogo={flogo} onTeam={go.onTeam} onRival={go.onRival} onMeeting={go.onMeeting} />
        </div>
        <LeagueFrameProvider value="open">
          <div className="min-w-0">
            <Trophies c={c} leagueId={leagueId} trophies={fid ? trophies.data : undefined} />
            {fid && t && !t.building && <Trades key={fid} fid={fid} trades={t} nameOf={(id) => t.owners?.[id]?.name ?? "A team"} onTrades={onTrades} />}
          </div>
        </LeagueFrameProvider>
      </div>
    </>
  );
}
