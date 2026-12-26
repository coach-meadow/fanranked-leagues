/**
 * The category strip: every category the league scores as a
 * box, hitting on the first line and pitching on the second, in the two team colors: navy when the LEFT team, the one in the
 * lead, won it, FanRanked green when the RIGHT team did, gray tied or not decided yet. `ResultDots` is the standings' Last 5: a dot per scored week, newest on the
 * right, open circles for the weeks still to play. `PlayoffLine` is the dashed rule under the last
 * playoff spot.
 */
import type { ReactNode } from "react";
import type { ScoringContext } from "@shared/hosted/scoringFormats";
import { weekResults } from "@shared/hosted/matchupOrder";

export { weekResults };
import { catLabel, isPitchCat, orderAllCats } from "./rosterRow";
import { useLeagueScoring } from "./leagueScoring";

/** "wide": the desktop season week's boxes, taller, with a readable label; they share the column (`fill`). */
/** "strip": a hosted league's desktop strips, the squares sharing a column at least nine wide. */
export type BoxSize = "desk" | "strip" | "phone" | "wide";
const DIM: Record<BoxSize, { w: number; h: number; gap: number; label: number; font: number }> = {
  desk: { w: 18, h: 10, gap: 3, label: 24, font: 8 },
  strip: { w: 18, h: 10, gap: 3, label: 24, font: 11 },
  phone: { w: 28, h: 12, gap: 4, label: 24, font: 9 },
  wide: { w: 23, h: 11, gap: 3, label: 24, font: 11 },
};
const WON = "hsl(var(--secondary))";
const LOST = "hsl(var(--primary))";
const TIED = "hsl(var(--muted-foreground) / 0.3)";

/** Hitting and pitching lines; `sctx` (the league's scoring context) puts a custom category on its own side. */
export function splitCats(categories: string[], sctx?: ScoringContext | null): { hit: string[]; pit: string[] } {
  const cats = orderAllCats(categories.map(String), sctx);
  return { hit: cats.filter((c) => !isPitchCat(c, sctx)), pit: cats.filter((c) => isPitchCat(c, sctx)) };
}

/** The strip's width in px, so a grid column can be sized to it. */
export function boxesWidth(categories: string[], size: BoxSize = "desk", sctx?: ScoringContext | null): number {
  const { hit, pit } = splitCats(categories, sctx);
  const n = Math.max(hit.length, pit.length, size === "strip" ? 9 : 0);
  const d = DIM[size];
  return d.label + 6 + n * d.w + Math.max(0, n - 1) * d.gap;
}

function LineLabel({ text, size, onNavy = false }: { text: string; size: BoxSize; onNavy?: boolean }) {
  return <span className={`shrink-0 ${size === "wide" || size === "strip" ? "text-[11px]" : "text-[9px]"} font-bold ${onNavy ? "text-secondary-foreground/60" : "text-muted-foreground"}`} style={{ width: DIM[size].label }}>{text}</span>;
}

/** On the navy phone hero (the synced look's Matchups hero, slice M13 Nov 23 2026): the left team white, the right
 *  team the app's light green, tied faint white. */
const ON_NAVY = { won: "#fff", lost: "var(--brand-line)", tied: "rgba(255,255,255,0.25)" };

function Boxes({ cats, winners, size, fill = false, onNavy = false }: { cats: string[]; winners: Record<string, string>; size: BoxSize; fill?: boolean; onNavy?: boolean }) {
  const sctx = useLeagueScoring();
  const d = DIM[size];
  const word = (w: string | undefined) => (w === "a" ? "left team won" : w === "b" ? "right team won" : w === "tie" ? "tied" : "not decided");
  const tone = onNavy ? ON_NAVY : { won: WON, lost: LOST, tied: TIED };
  return (
    <span className={fill ? "grid min-w-0 flex-1" : "grid"} style={{ gridTemplateColumns: `repeat(${cats.length}, ${fill ? "minmax(0, 1fr)" : `${d.w}px`})`, gap: d.gap }}>
      {cats.map((c) => <span key={c} title={`${catLabel(c, sctx)}: ${word(winners[c])}`} className="rounded-[2px]" style={{ height: d.h, background: winners[c] === "a" ? tone.won : winners[c] === "b" ? tone.lost : tone.tied }} />)}
    </span>
  );
}

/** The two lines of boxes for one matchup. `result` is the matchup's h2h_categories result (or null before it starts).
 *  `fill` (the synced league look's phone list, slice B5 Nov 22 2026): the boxes share the line's width. `onNavy` (the
 *  look's Matchups hero, slice M13): the boxes and labels in the hero's colors. */
export function CatBoxes({ result, categories, size = "desk", flip = false, fill = false, onNavy = false }: { result: any; categories: string[]; size?: BoxSize; /** the B side is drawn on the left (it leads) */ flip?: boolean; fill?: boolean; onNavy?: boolean }) {
  const sctx = useLeagueScoring();
  const { hit, pit } = splitCats(categories, sctx);
  const winners: Record<string, string> = {};
  for (const p of result?.perCategory ?? []) { const w = String(p.winner); winners[String(p.cat)] = flip ? (w === "a" ? "b" : w === "b" ? "a" : w) : w; }
  return (
    <span className={fill ? "flex w-full flex-col gap-1" : "flex flex-col gap-1"}>
      {hit.length > 0 && <span className="flex items-center gap-1.5"><LineLabel text="Hit" size={size} onNavy={onNavy} /><Boxes cats={hit} winners={winners} size={size} fill={fill} onNavy={onNavy} /></span>}
      {pit.length > 0 && <span className="flex items-center gap-1.5"><LineLabel text="Pit" size={size} onNavy={onNavy} /><Boxes cats={pit} winners={winners} size={size} fill={fill} onNavy={onNavy} /></span>}
    </span>
  );
}

/** The phone card's category chips: each category as a small filled cell with its
 *  label inside, green the first-listed team won it, red the other team did, gray tied or not decided; hitting
 *  on the first line, pitching on the second. `flip` reads the result from the B side.
 */
export function CatChips({ result, categories, flip = false }: { result: any; categories: string[]; flip?: boolean }) {
  const sctx = useLeagueScoring();
  const { hit, pit } = splitCats(categories, sctx);
  const winners: Record<string, string> = {};
  for (const p of result?.perCategory ?? []) winners[String(p.cat)] = String(p.winner);
  const cls = (c: string) => {
    const w = winners[c];
    const mine = w === (flip ? "b" : "a"), theirs = w === (flip ? "a" : "b");
    return mine ? "bg-secondary text-secondary-foreground" : theirs ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground";
  };
  const line = (cats: string[]) => (
    <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${cats.length}, minmax(0, 1fr))` }}>
      {cats.map((c) => <span key={c} className={`flex h-[26px] items-center justify-center overflow-hidden rounded-[5px] text-[10.5px] font-bold leading-none ${cls(c)}`}>{catLabel(c, sctx)}</span>)}
    </div>
  );
  return <div className="flex flex-col gap-1">{hit.length > 0 && line(hit)}{pit.length > 0 && line(pit)}</div>;
}

/** The last `slots` results as dots, open circles for weeks not played yet. */
const DOT: Record<string, string> = { W: "hsl(var(--success))", L: "hsl(var(--destructive))", T: TIED };

/** L17: the key under the standings for the Last 5 dots, drawn with the dots' own colors. */
export function ResultDotsKey(): ReactNode {
  const sw = (style: Record<string, string>, t: string, open = false) => <span className="inline-flex items-center gap-1"><span className={`h-2 w-2 rounded-full ${open ? "border border-border" : ""}`} style={style} />{t}</span>;
  return <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">Last 5:{sw({ background: DOT.W }, "Won")}{sw({ background: DOT.L }, "Lost")}{sw({ background: DOT.T }, "Tied")}{sw({}, "To play", true)}</span>;
}

export function ResultDots({ seq, slots = 5, size = 10 }: { seq: string[]; slots?: number; /** px; the phone standings put 8px dots beside the name */ size?: number }) {
  const last = seq.slice(-slots);
  const dim = { width: size, height: size };
  return (
    <span className={`inline-flex items-center ${size < 10 ? "gap-[3px]" : "gap-1"}`} aria-label={last.length ? `Last ${last.length}: ${last.join(" ")}` : "no weeks scored yet"}>
      {last.map((s, i) => <span key={i} className="rounded-full" style={{ ...dim, background: DOT[s] ?? TIED }} />)}
      {Array.from({ length: Math.max(0, slots - last.length) }).map((_, i) => <span key={`o${i}`} className="rounded-full border border-border" style={dim} />)}
    </span>
  );
}

/** The dashed rule under the last playoff spot. */
export function PlayoffLine({ spots, pad = "px-6" }: { spots: number; pad?: string }) {
  return (
    <div className={`flex items-center gap-2 py-1.5 ${pad} text-[11px] font-semibold text-muted-foreground`}>
      <span className="flex-1 border-t-2 border-dashed border-border" />Playoff Line, {spots} Teams<span className="flex-1 border-t-2 border-dashed border-border" />
    </div>
  );
}
