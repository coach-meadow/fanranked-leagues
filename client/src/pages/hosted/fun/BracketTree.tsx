/**
 * The playoff bracket on the hosted League tab: a column a round, each game a
 * box with both teams' seed, picture, name and record, and a line from every game to the next round. Which games feed
 * which, and who a round still to come waits for, is shared/hosted/bracketTree.ts. Consolation, place and toilet bowl
 * games sit under the bracket. In a rail the rounds stack, with no lines.
 */
import type { CSSProperties, ReactNode } from "react";
import { bracketTree, type TreeGame, type TreeRound, type TreeSide } from "@shared/hosted/bracketTree";
import { playoffRoundName, sideWon } from "@shared/hosted/bracket";
import { fmtIsoMonthDay } from "@shared/hosted/etTime";
import { ordinal } from "@shared/hosted/ordinal";
import { Avatar, FOCUS } from "./AppShell";
import { bracketGroups } from "./bracketView";
import { bigScore } from "./leagueHooks";
import { teamInitials } from "./teamInitials";

/** A team's picture and record beside its name. */
export type BracketTeamLook = (id: string) => { logo?: string | null; record: string | null; /** A place in the bracket no team holds yet: words, no picture. */ plain?: boolean };

/** The width between two rounds, half of it on each side of the line that joins them. */
export const HALF = 18;
const LINE = "absolute bg-secondary dark:bg-muted-foreground";
/** A past season's lines, in grey (./SeasonFinal). */
const SOFT_LINE = "absolute bg-[#B4BECB] dark:bg-muted-foreground";
const LABEL = "text-[12px] font-semibold text-muted-foreground";

const span = (r: { startsOn?: string | null; endsOn?: string | null }) => (r.startsOn && r.endsOn ? `${fmtIsoMonthDay(r.startsOn)} to ${fmtIsoMonthDay(r.endsOn)}` : "");
const stateOf = (ms: any[]) => (ms.length > 0 && ms.every((m) => m.status === "final") ? "Final" : ms.some((m) => m.live) ? "Live" : "");
const labelOf = (parts: string[]) => parts.filter(Boolean).join(", ");

/** Who a side of a game to come is waiting for. `before` is the round it comes from. */
function waitingFor(side: Exclude<TreeSide, { teamId: string }>, before: string): string {
  if ("rank" in side) return side.rank === side.of ? "Lowest seed left" : side.rank === 1 ? "Top seed left" : `${ordinal(side.rank)}-best seed left`;
  return side.winnerOf ? `Winner of ${side.winnerOf[0]} and ${side.winnerOf[1]}` : `${before.replace(/s$/, "")} winner`;
}

/** Where a game's line joins its neighbors': the first bends down, the last up, one alone runs straight. */
export const bend = (i: number, n: number): CSSProperties | null => (n < 2 ? null : i === 0 ? { top: "calc(50% - 1px)", bottom: 0 } : i === n - 1 ? { top: 0, height: "calc(50% + 1px)" } : { top: 0, bottom: 0 });
export function Half({ trunk, trunkAt = "right", soft = false }: { trunk: CSSProperties | null; trunkAt?: "left" | "right"; soft?: boolean }) {
  const line = soft ? SOFT_LINE : LINE;
  return (
    <span aria-hidden className="relative shrink-0 self-stretch" style={{ width: HALF }}>
      <i className={`${line} inset-x-0 h-0.5`} style={{ top: "calc(50% - 1px)" }} />
      {trunk && <i className={`${line} w-0.5`} style={{ ...trunk, [trunkAt]: -1 }} />}
    </span>
  );
}

/** The Matchups tab's last column: who won it, or the day it is decided. */
export interface BracketChampion { id: string | null; line: string }

export function BracketTree({ rounds, config, seeds, toiletSeeds, fname, team, me, stacked, champion, onOpen }: {
  rounds: readonly { round: number; matchups: readonly any[] }[]; config: any; seeds: Readonly<Record<string, number>>; toiletSeeds?: Record<string, number>; fname: (id: string) => string; team?: BracketTeamLook;
  /** The viewer's team. */ me?: string | null; /** A rail: rounds one under the other. */ stacked: boolean;
  /** The Matchups tab: the bracket ends at its champion, and a rail sets the last round in from a line. */ champion?: BracketChampion; /** Opens a drawn game; without it (a bracket not started) no game opens. */ onOpen?: (m: any) => void;
}) {
  const teams = Number(config?.teams ?? 0);
  const tree = bracketTree<any>({ rounds, seeds, config: config ?? {} });
  const ends = !!champion && !stacked;
  const columns = tree.length + (ends ? 1 : 0);
  const roomy = stacked || columns <= 3 && tree.length <= 2;
  const name = (round: number) => playoffRoundName(round, teams);

  const row = (key: string, second: boolean, body: ReactNode, mine = false) => (
    <span key={key} className={`flex min-h-[45px] w-full items-center py-[7px] ${roomy ? "gap-2.5 px-3" : "gap-2 px-2"} ${second ? "border-t border-border" : ""} ${mine ? "bg-primary/10" : ""}`}>{body}</span>
  );
  const teamRow = (id: string, s: "a" | "b", m: any, seed: number | undefined) => {
    const look = team?.(id);
    const played = !!m?.result && !!m.franchiseB;
    const won = played && sideWon(m.result, s);
    const beside = roomy && !played;
    return row(s, s === "b", <>
      {seed != null && <span className="w-3.5 shrink-0 text-center font-display text-[20px] leading-none text-primary">{seed}</span>}
      {!look?.plain && <Avatar text={teamInitials(fname(id))} src={look?.logo} size={roomy ? 26 : 22} textSize={11} title={fname(id)} teamId={id} />}
      <span className="min-w-0 flex-1 leading-tight [overflow-wrap:anywhere]">
        <span className={`${look?.plain ? "text-muted-foreground" : "text-primary"} ${won ? "font-bold" : played ? "font-medium" : "font-semibold"}`}>{fname(id)}</span>
        {!beside && look?.record && <span className="block pt-0.5 text-[12px] font-normal tabular-nums text-muted-foreground">{look.record}</span>}
      </span>
      {beside && look?.record && <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">{look.record}</span>}
      {played && <span className={`shrink-0 font-display text-[22px] leading-none tabular-nums ${won ? (champion ? "text-primary" : "text-secondary dark:text-foreground") : "text-muted-foreground"}`}>{bigScore(m.result, s)}</span>}
    </>, id === me);
  };
  const box = (last: boolean) => `block w-full overflow-hidden rounded-lg border bg-background text-left text-[13px] ${last ? "border-secondary dark:border-muted-foreground" : "border-border"}`;
  const drawnBox = (m: any, last: boolean, seedOf: Record<string, number>) => (
    <button key={m.id ?? m.franchiseA} type="button" disabled={!m.franchiseB || !onOpen} onClick={() => onOpen?.(m)} className={`${box(last)} ${m.franchiseB && onOpen ? "hover:border-primary" : ""} ${FOCUS}`}>
      {teamRow(m.franchiseA, "a", m, seedOf[m.franchiseA])}
      {m.franchiseB ? teamRow(m.franchiseB, "b", m, seedOf[m.franchiseB]) : row("b", true, <span className="text-muted-foreground">Bye</span>)}
    </button>
  );
  const gameBox = (g: TreeGame<any>, r: number) => {
    const last = r === tree.length - 1;
    if (g.game) return drawnBox(g.game, last, seeds);
    const before = r > 0 ? name(tree[r - 1].round) : "";
    const side = (x: TreeSide | null, s: "a" | "b") => (x && "teamId" in x ? teamRow(x.teamId, s, null, seeds[x.teamId]) : row(s, s === "b", <span className="text-muted-foreground">{x ? waitingFor(x, before) : "Bye"}</span>));
    return <div className={box(last)}>{side(g.a, "a")}{side(g.b, "b")}</div>;
  };
  const roundParts = (r: TreeRound<any>) => [name(r.round), labelOf([span(r), stateOf(r.games.flatMap((g) => (g.game ? [g.game] : [])))])];

  // A game with the games that feed it on its left. A round reseeding leaves open takes the whole round before as one.
  const stack = (r: number, picks: number[], joinsNext: boolean): ReactNode => {
    const items = (
      <div className="flex flex-col">
        {picks.map((k, i) => {
          const g = tree[r].games[k];
          const feeds = r === 0 || tree[r].open ? [] : tree[r - 1].open ? tree[r - 1].games.map((_, n) => n) : g.feeders;
          return (
            <div key={k} className="flex flex-1 items-center justify-end">
              {feeds.length > 0 && <>{stack(r - 1, feeds, true)}<Half trunk={null} /></>}
              {tree[r].open && <Half trunk={bend(i, picks.length)} trunkAt="left" />}
              <div className="relative my-2.5 w-[var(--round)] shrink-0" data-round={tree[r].round}>
                {k === 0 && <div className={`absolute inset-x-0 bottom-full pb-2 ${LABEL}`}>{roomy ? labelOf(roundParts(tree[r])) : roundParts(tree[r]).filter(Boolean).map((p) => <span key={p} className="block leading-snug">{p}</span>)}</div>}
                {gameBox(g, r)}
              </div>
              {joinsNext && <Half trunk={bend(i, picks.length)} />}
            </div>
          );
        })}
      </div>
    );
    return tree[r].open ? <div className="flex">{stack(r - 1, tree[r - 1].games.map((_, n) => n), true)}{items}</div> : items;
  };

  const sides = new Map<string, { label: string; matchups: any[] }>();
  for (const r of rounds) for (const g of bracketGroups([...r.matchups])) {
    if (!g.label) continue;
    sides.set(g.key, { label: g.label, matchups: [...(sides.get(g.key)?.matchups ?? []), ...g.matchups] });
  }
  const gaps = (columns - 1) * HALF * 2;
  const winner = champion?.id ? team?.(champion.id) : null;
  const title = ends && champion && (
    <div className="relative my-2.5 w-[var(--round)] shrink-0">
      <div className={`absolute inset-x-0 bottom-full pb-2 ${LABEL}`}>Champion</div>
      <div className={`flex min-h-[56px] items-center gap-2.5 rounded-lg border bg-background px-3 py-2 text-[13px] ${champion.id ? "border-2 border-[#C89B2B]" : "border-border text-muted-foreground"}`}>
        {champion.id && <Avatar text={teamInitials(fname(champion.id))} src={winner?.logo} size={40} title={fname(champion.id)} teamId={champion.id} />}
        <span className="min-w-0 leading-tight [overflow-wrap:anywhere]">{champion.id && <span className="block text-[14px] font-bold text-primary">{fname(champion.id)}</span>}<span className={champion.id ? "block pt-0.5 text-[12px] text-muted-foreground" : ""}>{champion.line}</span></span>
      </div>
    </div>
  );
  return (
    <>
      {stacked
        ? <div className="grid gap-4">{tree.map((r, i) => <div key={r.round} className={`grid gap-2 ${champion && i > 0 && i === tree.length - 1 ? "ml-2 border-l-2 border-secondary pl-3.5 dark:border-muted-foreground" : ""}`}><div className={LABEL}>{labelOf(roundParts(r))}</div>{r.games.map((g, k) => <div key={k}>{gameBox(g, i)}</div>)}</div>)}</div>
        : tree.length > 0 && (
          <div className="overflow-x-auto [container-type:inline-size]">
            <div className={`w-max ${roomy ? "pt-5" : "pt-8"}`} style={{ "--round": `max(${roomy ? 240 : 186}px, calc((100cqw - ${gaps}px) / ${Math.max(2, columns)}))` } as CSSProperties}>
              {title
                ? <div className="flex items-center">{stack(tree.length - 1, tree[tree.length - 1].games.map((_, k) => k), true)}<Half trunk={null} />{title}</div>
                : stack(tree.length - 1, tree[tree.length - 1].games.map((_, k) => k), false)}
            </div>
          </div>
        )}
      {[...sides].map(([key, g]) => (
        <div key={key} className="mt-4">
          <div className="mb-2 text-[13px] font-semibold text-secondary dark:text-foreground">{g.label}</div>
          <div className={`grid gap-x-9 gap-y-3 ${stacked ? "" : "grid-cols-2"}`}>
            {g.matchups.map((m) => <div key={m.id} className="min-w-0"><div className={`pb-1.5 ${LABEL}`}>{labelOf([span(m), stateOf([m])])}</div>{drawnBox(m, false, key === "toilet" ? toiletSeeds ?? {} : seeds)}</div>)}
          </div>
        </div>
      ))}
    </>
  );
}
