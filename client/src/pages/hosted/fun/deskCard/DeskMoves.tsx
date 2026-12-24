/**
 * The desktop hosted card's Moves: one strip of every team that has held
 * him, as wide as the time it had him, over every move in every season the league holds. The rows, the stretches and
 * the words come from shared/hosted/playerMoves.ts.
 */
import { useQuery } from "@tanstack/react-query";
import { contrastRatio } from "@shared/hosted/franchiseColors";
import { holdingSpans, INFERRED_MOVE_NOTE, isTeamName, type HoldingSpan, type PlayerMoveRow, type PlayerMovesResponse, type PlayerMoveType } from "@shared/hosted/playerMoves";
import { Loading, LoadError } from "../AppShell";
import { Line, MUTED_LINE, Sec } from "./parts";

const NO_TEAM = "#7A8698", POOL = "#DDE3EB";
const WORD: Partial<Record<PlayerMoveType, string>> = { drop: "text-destructive", notkept: "text-destructive", keeper: "text-primary", claim: "text-primary", add: "text-primary", draft: "text-primary" };
/** The strip's narrowest named stretch and closest dates, as a share of it. */
const NAMED = 9, APART = 8;
const days = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000;
const fullDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const monthYear = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

export function DeskMoves({ url, today }: { url: string; today: string }) {
  const q = useQuery<PlayerMovesResponse>({ queryKey: [url], staleTime: 5 * 60_000 });
  if (q.isLoading) return <Loading pad="px-0" />;
  if (q.error || !q.data) return <LoadError pad="px-0" error={q.error ?? new Error("His moves did not load.")} retry={() => q.refetch()} />;
  const d = q.data;
  const rows = d.seasons.flatMap((s) => s.rows);
  const colors = new Map((d.teams ?? []).map((t) => [t.name, t.color ?? NO_TEAM]));
  const spans = holdingSpans(d.seasons, today);
  return (
    <>
      {spans.some((s) => s.team) && <Sec title="Who Has Had Him" testId="player-moves-strip"><Strip spans={spans} colors={colors} /></Sec>}
      <Sec title="Every Move" right={rows.length ? `${d.heldText ? `${d.heldText} · ` : ""}${rows.length} ${rows.length === 1 ? "move" : "moves"}` : d.heldText ?? undefined} testId="player-moves">
        {rows.length === 0 && <div className="px-1 py-4" data-testid="player-moves-empty">{d.emptyTitle && <div className="text-[15px] font-semibold">{d.emptyTitle}</div>}<p className="mt-1 text-[13px] text-muted-foreground">{d.empty}</p></div>}
        {rows.map((r) => <Move key={r.key} r={r} colors={colors} />)}
        {d.pastLine && <div className={MUTED_LINE} data-testid="player-moves-past">{d.pastLine}</div>}
      </Sec>
    </>
  );
}

function Move({ r, colors }: { r: PlayerMoveRow; colors: ReadonlyMap<string, string> }) {
  const left = r.type === "drop" || r.type === "notkept";
  // The team the move is about: the one he joined, or the one that let him go.
  const team = left ? r.from : isTeamName(r.to) ? r.to : r.from;
  const from = !left && r.from && r.from !== team ? `From ${r.from}` : null;
  return (
    <Line className="!items-center !py-2.5">
      <i aria-hidden className="h-2.5 w-2.5 flex-none rounded-[2px]" style={{ background: left ? POOL : colors.get(team ?? "") ?? NO_TEAM }} />
      <span className="w-[118px] flex-none text-[12px] text-muted-foreground">{r.date ? fullDay(r.date) : r.dateText === "-" ? r.season : `${r.dateText}, ${r.season}`}</span>
      <b className={`w-[96px] flex-none font-semibold ${WORD[r.type] ?? ""}`} title={r.inferred ? INFERRED_MOVE_NOTE : undefined}>{r.move}</b>
      <span className="w-[190px] flex-none font-semibold text-primary [overflow-wrap:anywhere]">{team ?? "-"}</span>
      <span className="min-w-0 flex-1">{[from, r.detail?.replace(/ · /g, ". ")].filter(Boolean).join(". ")}</span>
      {r.price && <b className="whitespace-nowrap font-semibold tabular-nums">{r.price}</b>}
    </Line>
  );
}

function Strip({ spans, colors }: { spans: readonly HoldingSpan[]; colors: ReadonlyMap<string, string> }) {
  const a = days(spans[0].from), b = days(spans.at(-1)!.to), at = (d: string) => (100 * (days(d) - a)) / (b - a || 1);
  const marks: { x: number; text: string }[] = [];
  for (const s of spans) { const x = at(s.from); if (x <= 100 - APART && (!marks.length || x - marks.at(-1)!.x >= APART)) marks.push({ x, text: monthYear(s.from) }); }
  return (
    <div className="px-1">
      <div className="relative mb-1.5 mt-4 h-11">
        {spans.map((s) => {
          const x = at(s.from), w = at(s.to) - x, bg = s.team ? colors.get(s.team) ?? NO_TEAM : POOL;
          const name = s.team ?? "Free Agent";
          return <div key={s.from} title={`${name}, ${monthYear(s.from)} to ${monthYear(s.to)}`} aria-label={`${name}, ${monthYear(s.from)} to ${monthYear(s.to)}`} role="img" className="absolute inset-y-0 grid place-items-center overflow-hidden rounded px-1 text-center text-[12px] font-semibold leading-tight" style={{ left: `${x}%`, width: `calc(${w}% - 2px)`, minWidth: 3, background: bg, color: contrastRatio(bg, "#FFFFFF") >= 4 ? "#FFFFFF" : "#132339" }}>{s.team && w >= NAMED ? s.team : ""}</div>;
        })}
      </div>
      <div className="relative h-5 text-[12px] text-muted-foreground">
        {marks.map((m) => <span key={m.x} className="absolute whitespace-nowrap" style={{ left: `${m.x}%` }}>{m.text}</span>)}
        <span className="absolute right-0">{monthYear(spans.at(-1)!.to)}</span>
      </div>
    </div>
  );
}
