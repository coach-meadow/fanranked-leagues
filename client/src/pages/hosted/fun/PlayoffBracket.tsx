/**
 * Playoff bracket (hardening plan 0.2): rounds, seeds, scores and the champion
 * on the Matchups tab at both widths; Start and Advance for the commissioner
 * under League settings, Season. Rounds start and advance on their own from
 * the nightly job; the controls are for the commissioner who will not wait.
 */
import { Fragment, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { SmallButton, Section, fmtDay } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { errMsg } from "./Sheet";
import { useFramePad, useLeagueFrame } from "./leagueFrame";
import { BracketTree, type BracketTeamLook } from "./BracketTree";
import { ProjectedBracket, useSeeds } from "./ProjectedBracket";
import { MatchupSheet } from "./MatchupSheet";
import { bracketOptions, playoffControls, playoffRoundName, sideOptionHint, sideWon, scoreText } from "@shared/hosted/bracket";
import { withLive } from "./liveMatchup";
import { BRACKET_INFO, bracketGroups, bracketIntro, bracketPlaceLine, bracketShapeLine, bracketStatusLine } from "./bracketView";
import { playoffDates } from "@shared/hosted/bracketTree";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import { plural } from "@shared/hosted/ordinal";

type Ctx = { leagueId: string; isCommissioner: boolean; seasonYear: number };

/** "card": inside the League tab's Standings card, with no head of its own. */
type Frame = "phone" | "desktop" | "settings" | "card";

export function BracketPanel({ ctx, fname, live, frame, controls = false, team, myFranchiseId, toChampion = false, tabs, league }: { /** With it, a desktop card draws the bracket as it would start today, before the first round exists. */ league?: any; ctx: Ctx; fname: (id: string) => string; live?: { week: number; matchups: any[] } | null; frame: Frame; controls?: boolean; team?: BracketTeamLook; /** The viewer's team, tinted on the League tab. */ myFranchiseId?: string | null; /** The desktop Matchups tab: the bracket ends at its champion, and the head says its size. */ toChampion?: boolean; /** The desktop Matchups tab: its views, under the card's head. */ tabs?: ReactNode }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { data, error } = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/playoffs`] });
  const [open, setOpen] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);
  const compact = frame !== "desktop" && frame !== "card";
  const tab = useLeagueFrame();
  const boxed = tab != null && !compact;
  const pad = useFramePad(compact ? "px-4" : "px-6");
  // The settings screen and the Standings card say what is missing; a card of its own draws nothing.
  const says = frame === "settings" || frame === "card";

  const act = async (path: string, done: string) => {
    setBusy(true);
    try {
      await apiRequest("POST", `/api/hosted/leagues/${ctx.leagueId}/playoffs/${path}`, {});
      qc.invalidateQueries({ predicate: (x) => String(x.queryKey[0] ?? "").startsWith(`/api/hosted/leagues/${ctx.leagueId}`) });
      toast({ title: done });
    } catch (e) {
      toast({ title: "Nothing changed", description: errMsg(e), variant: "destructive" });
    } finally { setBusy(false); }
  };

  const rounds: any[] = data?.rounds ?? [];
  const projected = useSeeds(league ?? {}, boxed && !!league && !!data?.configured && rounds.length === 0, false);
  const configured = Boolean(data?.configured);
  if (error) return says ? <div className={`${pad} py-3 text-[13px] text-destructive`}>The bracket did not load. {errMsg(error)}</div> : null;
  if (!data) return says ? <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>Loading.</div> : null;
  if (!configured && rounds.length === 0) return says ? <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>{frame === "settings" ? "No playoffs are configured. Set the playoff teams above to add a bracket." : "This league has no playoffs."}</div> : null;

  const cfg = data.config ?? {};
  const teams = Number(cfg.teams ?? 0);
  const seeds: Record<string, number> = data.seeds ?? {};
  const can = playoffControls({ rounds, regularFinal: !!data.regularFinal, champion: data.champion ?? null });
  const champion = data.champion ? fname(data.champion) : null;
  const placeLine = bracketPlaceLine(data, fname);
  const introLine = bracketIntro(data, fmtDay);

  // Before the first round: the bracket as it stands today, with how the playoffs run behind the "i".
  const ahead = boxed && league && introLine && data.startsOn && projected.seeded.length > 1;
  const intro = introLine && !ahead ? <div className={`${pad} py-3 text-[13px] text-muted-foreground`}>{introLine}</div> : null;

  const controlRow = controls && ctx.isCommissioner ? (
    <div className={`${frame === "phone" ? "grid gap-2" : "flex flex-wrap items-center gap-2"} ${pad} pb-3`}>
      {can.showStart && <SmallButton disabled={busy || !can.canStart} onClick={() => act("start", "Playoffs started")}>Start Playoffs</SmallButton>}
      {can.showAdvance && <SmallButton variant="outline" disabled={busy || !can.canAdvance} onClick={() => act("advance", "Round advanced")}>Advance Round</SmallButton>}
      <span className="text-[12px] text-muted-foreground">{can.line}</span>
    </div>
  ) : null;

  // The Matchups tab: the champion's box closes the bracket, so the line over it keeps only the other places.
  const titleBox = boxed && toChampion;
  const lastDay = rounds.length || ahead ? playoffDates({ config: cfg, startsOn: data.startsOn, rounds }).at(-1)?.date : null;
  const seedLine = data.champion ? [seeds[data.champion] ? `${seeds[data.champion]} seed` : "", team?.(data.champion)?.record ?? ""].filter(Boolean).join(", ") : "";
  const otherPlaces = [data.consolationChampion ? `Consolation: ${fname(data.consolationChampion)}` : "", placeLine.replace(/ · /g, ", ")].filter(Boolean).join(", ");
  const body = ahead ? (
    <div className={`${pad} py-3`}>
      {projected.held && tab === "open" && <div className="mb-3 text-[12px] text-muted-foreground">{projected.line}</div>}
      <ProjectedBracket league={league} seeds={projected} startsOn={String(data.startsOn).slice(0, 10)} fname={fname} team={team} me={myFranchiseId ?? null} stacked={tab === "open"} champion={titleBox ? { id: null, line: lastDay ? `Decided ${fmtIsoMonthDay(lastDay)}` : "" } : undefined} />
    </div>
  ) : rounds.length === 0 ? null : (
    <div className={`${pad} py-3`}>
      {titleBox && champion && otherPlaces && <div className="mb-3 text-[12px] text-muted-foreground">{otherPlaces}</div>}
      {champion && !titleBox && (
        <div className="mb-3 flex items-baseline gap-2">
          <span className="font-display text-[22px] leading-none">Champion: {champion}</span>
          <span className="text-[12px] text-muted-foreground">{ctx.seasonYear}{data.consolationChampion ? ` · Consolation: ${fname(data.consolationChampion)}` : ""}{placeLine ? ` · ${placeLine}` : ""}</span>
        </div>
      )}
      {boxed ? <BracketTree rounds={rounds.map((r: any) => ({ round: r.round, matchups: r.matchups.map((m: any) => withLive(live, m)) }))} config={cfg} seeds={seeds} toiletSeeds={data.toiletSeeds} fname={fname} team={team} me={myFranchiseId} stacked={tab === "open"} champion={titleBox ? { id: data.champion ?? null, line: data.champion ? seedLine : lastDay ? `Decided ${fmtIsoMonthDay(lastDay)}` : "" } : undefined} onOpen={setOpen} /> :
      <div className={compact ? "flex flex-col gap-4" : "overflow-x-auto"}>
        <div className={compact ? "contents" : "grid gap-4"} style={compact ? undefined : { gridTemplateColumns: `repeat(${rounds.length}, minmax(200px, 1fr))` }}>
          {rounds.map((r: any) => {
            const ms = r.matchups.map((m: any) => withLive(live, m));
            const first = ms[0];
            const rowsFor = (list: any[]) => list.map((m: any) => (
              <div key={m.id} role="button" tabIndex={0} onClick={() => m.franchiseB && setOpen(m)} onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && m.franchiseB) { e.preventDefault(); setOpen(m); } }} className="cursor-pointer border-b border-border/70 py-2 last:border-b-0">
                {(["a", "b"] as const).map((side) => {
                  const fid = side === "a" ? m.franchiseA : m.franchiseB;
                  const won = sideWon(m.result, side);
                  return (
                    <div key={side} className={`flex items-center gap-2 text-sm ${won ? "font-bold text-primary" : "font-semibold"}`}>
                      <span className="w-5 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">{fid && seeds[fid] ? seeds[fid] : ""}</span>
                      <span className="min-w-0 flex-1 leading-tight [overflow-wrap:anywhere]">{fid ? fname(fid) : "Bye"}</span>
                      <span className="shrink-0 text-[13px] tabular-nums">{scoreText(m.result, side)}</span>
                    </div>
                  );
                })}
                <div className="pl-7 text-[11px] text-muted-foreground">{bracketStatusLine(m, fmtDay)}</div>
              </div>
            ));
            return (
              <div key={r.round}>
                <div className="flex items-baseline justify-between border-b border-border pb-1">
                  <span className="font-display text-[18px] leading-none">{playoffRoundName(r.round, teams)}</span>
                  {first && <span className="text-[11px] text-muted-foreground">{fmtDay(first.startsOn)} to {fmtDay(first.endsOn)}</span>}
                </div>
                {bracketGroups(ms).map((g) => {
                  const head = g.label == null ? null : <div className="mt-2 text-[11px] font-bold text-muted-foreground">{g.label}</div>;
                  // A place group sits in its own box; the others stay beside the round's rows (last:border-b-0).
                  return g.key.startsWith("place") ? <div key={g.key}>{head}{rowsFor(g.matchups)}</div> : <Fragment key={g.key}>{head}{rowsFor(g.matchups)}</Fragment>;
                })}
              </div>
            );
          })}
        </div>
      </div>}
      {open && <MatchupSheet leagueId={ctx.leagueId} matchup={open} onClose={() => setOpen(null)} />}
    </div>
  );

  if (frame === "phone") return <><Section label="Playoffs" />{intro}{body}</>;
  // Oct 5 2026: the Bebas card head every desktop card uses (was a 15px bold line).
  if (frame === "desktop") return <Card><CardHead title={titleBox && champion ? `${ctx.seasonYear} Playoffs` : "Playoffs"} right={titleBox && tab === "navy" ? <span className="text-[12px] text-muted-foreground">{champion ? plural(teams, "Team") : [bracketShapeLine({ ...cfg, teams }), ahead ? projected.line : ""].filter(Boolean).join(", ")}</span> : undefined} info={boxed && (rounds.length > 0 || ahead) ? <>{ahead && <span>{introLine}</span>}<BracketInfo config={cfg} /></> : undefined} />{tabs}{intro}{body}</Card>;
  return <>{intro}{controlRow}{body}</>;
}

/** What the League tab's bracket says behind the "i". */
function BracketInfo({ config }: { config: any }) {
  const ok = bracketOptions(Number(config?.teams ?? 0));
  return (<>
    <span>{BRACKET_INFO}</span>
    {config?.reseed && ok.reseed && <span>Reseeded every round. {sideOptionHint("reseed", ok)}</span>}
  </>);
}
