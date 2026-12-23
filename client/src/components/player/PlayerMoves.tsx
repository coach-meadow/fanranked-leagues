/**
 * The player card's Moves tab: his moves in this league in every season FanRanked holds, newest first.
 * One component for every card that shows it: The read and every word come from the server (shared/hosted/playerMoves.ts); this draws.
 *
 * A timeline: a navy square and the year for each season with its
 * count line, one line down the left, a ring a move (solid in the color of the team he joined, dashed in the color of
 * the team that let him go, the move's icon inside), the move in bold, From and To as team chips, a trade's other
 * pieces under it, the price on the right. The rows sit on a real calendar ("if things happen quickly they are close
 * together and if they are far apart then the timeline reflects that"): shared/hosted/movesTimeline.ts places them
 * from the rows' measured heights, with a labeled break for a long gap and light month ticks.
 *
 * Two layouts by the tab's own width: columns (date, line, move, From and To, price) where it is wide, and two lines a
 * row on a phone or a narrow panel. Everything wraps but the dates, prices and player names; nothing is clipped, and
 * nothing scrolls sideways. With no moves, a dashed box says so and when he can first move (the server's words).
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { franchiseAbbr, franchiseSoftColors, FRANCHISE_PALETTE } from "@shared/hosted/franchiseColors";
import { INFERRED_MOVE_NOTE, isTeamName, priceParts, tradeDetailParts, type PlayerMoveRow, type PlayerMoveType, type PlayerMovesResponse, type PlayerMovesTeam } from "@shared/hosted/playerMoves";
import { NARROW_TIMELINE, WIDE_TIMELINE, layoutTimeline, type TimelineLayout } from "@shared/hosted/movesTimeline";

/** The width from which the tab draws its columns. */
const WIDE_FROM = 640;
/** The width from which the legend shows. */
const LEGEND_FROM = 480;
/** A team the league does not name today (an old name nothing links), and a move with no team. */
const NO_TEAM = "#4B5563";
const NAVY = "#1C3354";
const LINE = "#D5DCE4";

const ICON: Record<PlayerMoveType, ReactNode> = {
  draft: <><rect x="8" y="2" width="8" height="4" rx="1" /><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" /><path d="M12 11h4M12 16h4M8 11h.01M8 16h.01" /></>,
  keeper: <><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>,
  // The keeper's lock, open: the team let him go at renewal.
  notkept: <><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 7.9-1" /></>,
  claim: <><circle cx="12" cy="12" r="9" /><path d="M15 9.2c-.5-.9-1.6-1.4-3-1.4-1.7 0-3 .8-3 2.1 0 2.9 6 1.5 6 4.4 0 1.3-1.3 2.1-3 2.1-1.4 0-2.6-.5-3-1.5M12 6v1.8M12 16.2V18" /></>,
  add: <><circle cx="12" cy="12" r="9" /><path d="M12 8v8M8 12h8" /></>,
  drop: <><circle cx="12" cy="12" r="9" /><path d="M8 12h8" /></>,
  trade: <><path d="M8 3 4 7l4 4" /><path d="M4 7h16" /><path d="m16 21 4-4-4-4" /><path d="M20 17H4" /></>,
  commish: <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />,
};
function MoveIcon({ type, size }: { type: PlayerMoveType; size: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="block flex-none">{ICON[type]}</svg>;
}

/** The ring: the team he joined (a drop: the team he left, dashed), its color soft inside and full on the edge. */
function Ring({ color, dashed, size, type }: { color: string; dashed: boolean; size: number; type: PlayerMoveType }) {
  const soft = franchiseSoftColors(color);
  return (
    <span className="relative flex flex-none items-center justify-center rounded-full" style={{ width: size, height: size, border: `2px ${dashed ? "dashed" : "solid"} ${color}`, background: dashed ? "#FFFFFF" : soft.bg, color: soft.fg }}>
      <MoveIcon type={type} size={size >= 30 ? 15 : size >= 24 ? 13 : 10} />
    </span>
  );
}

type Teams = Map<string, PlayerMovesTeam>;
const colorOf = (teams: Teams, name: string | null | undefined) => (isTeamName(name) ? teams.get(name)?.color ?? NO_TEAM : null);
/** A move's ring: a drop or a Not Kept is the team he left, dashed; every other move the team he joined (a
 *  commissioner move with no team: navy). */
function rowRing(r: PlayerMoveRow, teams: Teams, size: number) {
  const dashed = r.type === "drop" || r.type === "notkept";
  const color = colorOf(teams, dashed ? r.from : r.to) ?? (r.type === "commish" ? NAVY : NO_TEAM);
  return <Ring color={color} dashed={dashed} size={size} type={r.type} />;
}

/** An offseason row says where it comes from on hover: no host records it. */
const moveTitle = (r: PlayerMoveRow) => (r.inferred ? INFERRED_MOVE_NOTE : undefined);

function Chip({ team }: { team: PlayerMovesTeam }) {
  const soft = franchiseSoftColors(team.color ?? NO_TEAM);
  return <span className="mt-px inline-flex h-[18px] min-w-[30px] flex-none items-center justify-center whitespace-nowrap rounded border px-[5px] text-[10.5px] font-bold leading-none" style={{ background: soft.bg, color: soft.fg, borderColor: soft.line }}>{team.abbr}</span>;
}
/** A From or To: a team as its chip and name; the pool he came from or went to in muted words. */
function Side({ name, teams }: { name: string; teams: Teams }) {
  const team = isTeamName(name) ? teams.get(name) ?? { name, abbr: franchiseAbbr(name), color: null } : null;
  if (!team) return <span className="text-muted-foreground">{name}</span>;
  return <span className="inline-flex min-w-0 items-start gap-1.5"><Chip team={team} /><span className="min-w-0 [overflow-wrap:anywhere]">{team.name}</span></span>;
}
function FromTo({ r, teams, size }: { r: PlayerMoveRow; teams: Teams; size: number }) {
  const sides = [r.from, r.to].filter((x): x is string => !!x);
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1" style={{ fontSize: size }}>
      {sides.map((name, i) => (
        <span key={i} className="contents">
          {i > 0 && <ArrowRight className="h-3.5 w-3.5 flex-none text-muted-foreground" aria-label="to" />}
          <Side name={name} teams={teams} />
        </span>
      ))}
    </div>
  );
}
/** A trade's other pieces: "For" what his old team got, "With" what went along; a player's name kept on one line. */
function Pieces({ detail }: { detail: string | null }) {
  const parts = tradeDetailParts(detail);
  if (!parts.length) return null;
  return (
    <div className="text-[12px] leading-[1.45] text-muted-foreground">
      {parts.map((p, i) => (
        <span key={i}>
          {i > 0 && " · "}
          {p.key && <><b className="font-bold text-secondary">{p.key}</b>{" "}</>}
          {p.pieces.map((x, j) => <span key={j}>{j > 0 && ", "}<span className={`font-medium text-foreground ${x.pick ? "" : "whitespace-nowrap"}`}>{x.text}</span></span>)}
        </span>
      ))}
    </div>
  );
}
function Price({ price }: { price: string | null }) {
  if (!price) return null;
  const p = priceParts(price);
  return <span className="whitespace-nowrap tabular-nums"><b className="font-bold">{p.strong}</b>{p.rest && <span className="font-medium text-muted-foreground">{p.rest}</span>}</span>;
}

function Legend() {
  // A filled brown ring with the add icon, a dashed orange ring with the drop icon.
  return (
    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1.5 text-[11.5px] text-muted-foreground" data-testid="player-moves-legend">
      <span className="inline-flex items-center gap-1.5"><Ring color={FRANCHISE_PALETTE[8]} dashed={false} size={18} type="add" />Filled Ring: the Team He Joined</span>
      <span className="inline-flex items-center gap-1.5"><Ring color={FRANCHISE_PALETTE[4]} dashed size={18} type="drop" />Dashed Ring: the Team He Left</span>
      <span>Icon: the Move</span>
    </div>
  );
}

/** The axis break for a long gap: the line goes dashed with a zig-zag, and the time that passed beside it. */
function Break({ top, height, label, x, labelX }: { top: number; height: number; label: string; x: number; labelX: number }) {
  return (
    <div className="absolute left-0 right-0" style={{ top, height }} data-testid="player-moves-break">
      <span className="absolute bg-background" style={{ left: x - 7, width: 14, top: 0, height }} />
      <span className="absolute" style={{ left: x - 1, top: 2, height: height / 2 - 9, borderLeft: `2px dashed ${LINE}` }} />
      <svg className="absolute" style={{ left: x - 6, top: height / 2 - 7 }} width="12" height="14" viewBox="0 0 12 14" fill="none" stroke="#AEB9C7" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 0v2l4 2.5-8 5 4 2.5v2" /></svg>
      <span className="absolute" style={{ left: x - 1, top: height / 2 + 9, height: height / 2 - 11, borderLeft: `2px dashed ${LINE}` }} />
      <span className="absolute -translate-y-1/2 whitespace-nowrap text-[11.5px] font-medium text-muted-foreground" style={{ left: labelX, top: height / 2 }}>{label}</span>
    </div>
  );
}

const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** The tab's own width and each row's height, measured before paint and again whenever either changes. */
function useMeasured(keys: string) {
  const ref = useRef<HTMLDivElement>(null);
  const [m, setM] = useState<{ width: number; heights: Record<string, number> }>({ width: 0, heights: {} });
  useBrowserLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const heights: Record<string, number> = {};
      el.querySelectorAll<HTMLElement>("[data-move-row]").forEach((r) => { heights[r.dataset.moveRow!] = r.offsetHeight; });
      const width = el.clientWidth;
      setM((old) => (old.width === width && JSON.stringify(old.heights) === JSON.stringify(heights) ? old : { width, heights }));
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    el.querySelectorAll("[data-move-row]").forEach((r) => ro.observe(r));
    return () => ro.disconnect();
  }, [keys]);
  return { ref, ...m };
}

/** The timeline: season headers, rows, breaks and ticks at the places movesTimeline gives them. */
function Timeline({ data, width, heights }: { data: PlayerMovesResponse; width: number; heights: Record<string, number> }) {
  const teams: Teams = new Map((data.teams ?? []).map((t) => [t.name, t]));
  const wide = width >= WIDE_FROM;
  const metrics = wide ? WIDE_TIMELINE : NARROW_TIMELINE;
  const layout: TimelineLayout = layoutTimeline(data.seasons.map((s) => ({ season: s.season, moves: s.rows.map((r) => ({ date: r.date, height: heights[r.key] ?? 0 })) })), metrics);
  // Where the line runs (its center) and where the words beside it start.
  const x = wide ? 116 : 18;
  const textX = wide ? 144 : 42;
  return (
    <div className={`relative ${wide ? "mt-3.5" : "mt-2"}`} style={{ height: layout.height }} data-testid="player-moves-timeline" data-layout={wide ? "wide" : "narrow"}>
      <span className="absolute" style={{ left: x - 1, width: 2, top: 0, height: layout.height, background: LINE }} />
      {layout.ticks.map((t, i) => (
        <div key={`t${i}`} className="absolute left-0 right-0" style={{ top: t.top }} data-testid="player-moves-tick">
          <span className="absolute" style={{ left: x - 5, width: 10, top: 0, height: 1, background: "#C4CDD8" }} />
          <span className={`absolute -translate-y-1/2 text-[10.5px] leading-none text-[#8B9099] ${wide ? "text-right" : ""}`} style={wide ? { right: `calc(100% - ${x - 24}px)` } : { left: textX }}>{t.label}</span>
        </div>
      ))}
      {layout.breaks.map((b, i) => <Break key={`b${i}`} top={b.top} height={b.height} label={b.label} x={x} labelX={textX} />)}
      {data.seasons.map((s, si) => {
        const top = layout.seasons.find((x) => x.season === s.season)?.top ?? 0;
        return (
          <section key={s.season} data-testid={`player-moves-${s.season}`}>
            {wide ? (
              <div className="absolute left-0 right-0 grid grid-cols-[96px_40px_minmax(0,1fr)] items-center" style={{ top, height: metrics.headerHeight }}>
                <h4 className="pr-1 text-right font-display font-normal text-secondary" style={{ fontSize: 32, lineHeight: 1, margin: 0 }}>{s.label}</h4>
                <span className="flex justify-center"><span className="h-3.5 w-3.5 rounded-[3px] bg-secondary" /></span>
                <span className="pl-1.5 text-[12.5px] text-muted-foreground">
                  {s.tally.map((t, i) => <span key={i}>{i > 0 && " · "}<b className="font-bold tabular-nums text-foreground">{t.value}</b> {t.word}</span>)}
                </span>
              </div>
            ) : (
              <div className="absolute left-0 right-0 grid grid-cols-[36px_minmax(0,1fr)] items-center" style={{ top, height: metrics.headerHeight }}>
                <span className="flex justify-center"><span className="h-3.5 w-3.5 rounded-[3px] bg-secondary" /></span>
                <div className="flex items-baseline gap-1.5 pl-1.5"><h4 className="font-display font-normal text-secondary" style={{ fontSize: 26, lineHeight: 1, margin: 0 }}>{s.label}</h4><span className="text-[12px] text-muted-foreground">{s.note}</span></div>
              </div>
            )}
            {s.rows.map((r, i) => (
              <div key={r.key} data-move-row={r.key} className={`absolute left-0 right-0 grid ${wide ? "grid-cols-[96px_40px_150px_minmax(0,1fr)_150px] items-start" : "grid-cols-[36px_minmax(0,1fr)]"}`} style={{ top: layout.rows[si]?.[i] ?? 0 }}>
                {wide ? (
                  <>
                    <span className="whitespace-nowrap pr-1 pt-[13px] text-right text-[12.5px] tabular-nums text-muted-foreground">{r.dateText}</span>
                    <span className="flex justify-center py-[7px]">{rowRing(r, teams, 30)}</span>
                    <span className="pl-2 pt-3 text-[13.5px] font-bold" title={moveTitle(r)}>{r.move}</span>
                    <div className="flex min-w-0 flex-col gap-1 py-2.5"><FromTo r={r} teams={teams} size={13} /><Pieces detail={r.detail} /></div>
                    <span className="pt-3 text-right text-[13px]"><Price price={r.price} /></span>
                  </>
                ) : (
                  <>
                    <span className="flex justify-center pt-1.5">{rowRing(r, teams, 28)}</span>
                    <div className="flex min-w-0 flex-col gap-1 pb-3.5 pl-1.5 pt-1.5">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className="text-[13.5px] font-bold" title={moveTitle(r)}>{r.move}</span>
                        <span className="whitespace-nowrap text-[12px] tabular-nums text-muted-foreground">{r.dateText}</span>
                        <span className="ml-auto text-[13px]"><Price price={r.price} /></span>
                      </div>
                      <FromTo r={r} teams={teams} size={12.5} />
                      <Pieces detail={r.detail} />
                    </div>
                  </>
                )}
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}

/** The tab's body for one answer. `everySeason`: opens Bring In Every Season, where a synced Fantrax league holds only
 *  this season and the viewer may bring the rest in; without it the line says what is missing and nothing more. */
export function PlayerMovesView({ data, everySeason }: { data: PlayerMovesResponse; everySeason?: (() => void) | null }) {
  const { ref, width, heights } = useMeasured(data.seasons.flatMap((s) => s.rows.map((r) => r.key)).join("|"));
  return (
    <div ref={ref} className="flex flex-col" data-testid="player-moves">
      {/* No moves: a dashed box with the heading and when he can first move; an older answer
          has no heading and shows its line alone.
          */}
      {data.seasons.length === 0 && (
        <div className="flex flex-col items-start gap-1.5 rounded-xl border border-dashed border-[#C3C9D6] p-[22px]" data-testid="player-moves-empty">
          {data.emptyTitle && <div className="text-[15px] font-bold">{data.emptyTitle}</div>}
          <p className="text-[13px] leading-normal text-muted-foreground">{data.empty}</p>
        </div>
      )}
      {/* The legend where it fits on a line or so; a phone's rows say the move in words beside each ring. */}
      {data.seasons.length > 0 && <>{(width === 0 || width >= LEGEND_FROM) && <Legend />}<Timeline data={data} width={width} heights={heights} /></>}
      {data.pastLine && (
        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-[12.5px] text-muted-foreground" data-testid="player-moves-past">
          <span>{data.pastLine}</span>
          {everySeason && <button type="button" onClick={everySeason} className="font-semibold text-primary underline underline-offset-2" data-testid="player-moves-every-season">Bring In Every Season</button>}
        </div>
      )}
    </div>
  );
}

/** The tab's read (`url`: the league's GET .../player/:playerId/moves) and its body. */
export function PlayerMovesPanel({ url, everySeason }: { url: string; everySeason?: (() => void) | null }) {
  const q = useQuery<PlayerMovesResponse>({ queryKey: [url], staleTime: 5 * 60_000 });
  if (q.data) return <PlayerMovesView data={q.data} everySeason={everySeason} />;
  if (q.isError) {
    return (
      <p className="text-[13px] text-muted-foreground">
        His moves did not load. <button type="button" onClick={() => q.refetch()} className="font-semibold text-primary">Try again</button>
      </p>
    );
  }
  return <p className="text-[13px] text-muted-foreground">Loading his moves</p>;
}
