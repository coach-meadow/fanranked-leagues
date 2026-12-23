/**
 * The matchup head, shared by the phone matchup card and the matchup screen: the two teams in equal columns either side of a large centered score, each column a badge, the name and
 * the record, the leader (or the viewer) on the left in navy and the other team on the right in FanRanked green.
 * The status under the score says Final, Live or Preview, with the tie count only when there is one.
 *
 * The card keeps its own spacing (fixed 36/34/16 rows, a 5px gap). The screen sets the same pieces tighter: the
 * name box is one line tall when both names fit on one line, the gaps are 2px, the losing number goes gray, and a
 * one-win league (h2hMode most_categories) shows a Win, Loss or Tie pill under each record. Desktop has its own
 * wide head (MatchupHeadDesk): badge, name and record in a row on each side, the score in a fixed center column.
 */
import type { ReactNode } from "react";
import { Avatar } from "./AppShell";
import { TeamLine, useTeamMarks } from "@/components/leagues/look/kit";

export interface PhoneMatchupTeam {
  /** The team's id, for its manager's name under the synced league look's "none" marks (slice A1, Nov 22 2026). */
  id?: string | null;
  name: string;
  /** "224-148-24 · 1st", or the manager when no record is known. */
  line?: string | null;
  logo?: string | null;
}

export type MatchupOutcome = "win" | "loss" | "tie";

export const initials = (name: string) => name.replace(/[^\p{L}\p{N} ]/gu, "").split(" ").filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase() || "FR";
/** Two lines of 17px hold about 16 characters a line at 14.5px; longer names step down rather than wrap a third time. */
const nameSize = (n: string) => (n.length > 32 ? "11px" : n.length > 24 ? "12px" : n.length > 16 ? "13px" : "14.5px");
/** The score is sized by its total characters so "14 - 14" and points scores ("112.5") stay inside the score column. */
export const scoreSize = (a: string, b: string) => { const n = a.length + b.length; return n <= 3 ? 52 : n <= 4 ? 46 : n <= 6 ? 36 : n <= 8 ? 30 : 24; };
/** "1 tie", "2 ties", or nothing when no category is tied. */
export const tiesLabel = (ties: number) => (ties > 0 ? `${ties} ${ties === 1 ? "tie" : "ties"}` : "");
export const tieText = (ties: number) => (ties > 0 ? ` · ${tiesLabel(ties)}` : "");

const PILL: Record<MatchupOutcome, { label: string; cls: string }> = {
  win: { label: "Win", cls: "bg-primary text-primary-foreground" },
  loss: { label: "Loss", cls: "bg-muted text-muted-foreground" },
  tie: { label: "Tie", cls: "bg-secondary/10 text-secondary" },
};

/** The one-win result pill: Win (green), Loss (gray) or Tie (navy-soft). */
export function OutcomePill({ outcome }: { outcome: MatchupOutcome }) {
  const p = PILL[outcome];
  return <span className={`whitespace-nowrap rounded-full px-2.5 py-px text-[11px] font-extrabold leading-4 ${p.cls}`}>{p.label}</span>;
}

const toneText = (tone: "left" | "right") => (tone === "left" ? "text-secondary" : "text-primary");

function TeamName({ name, tone, onClick, style, className }: { name: string; tone: "left" | "right"; onClick?: () => void; style?: React.CSSProperties; className: string }) {
  const cls = `${className} ${toneText(tone)}`;
  return onClick
    ? <button type="button" className={cls} style={style} onClick={(e) => { e.stopPropagation(); onClick(); }}>{name}</button>
    : <span className={cls} style={style}>{name}</span>;
}

function TeamBlock({ team, tone, screen, nameH, outcome, onTeam, tapBlock = false }: { team: PhoneMatchupTeam; tone: "left" | "right"; screen: boolean; nameH: number; outcome?: MatchupOutcome | null; onTeam?: () => void; /** the whole block opens the team, not only the name */ tapBlock?: boolean }) {
  const { marks, managerOf } = useTeamMarks();
  // The synced league look (slice A1, Nov 22 2026): no circle, the name with its manager under it.
  if (marks === "none") {
    const block = tapBlock && !!onTeam;
    const nameEl = block
      ? <span className={`font-bold leading-[17px] [overflow-wrap:anywhere] group-hover:underline ${toneText(tone)}`} style={{ fontSize: nameSize(team.name) }}>{team.name}</span>
      : <TeamName name={team.name} tone={tone} onClick={onTeam} className="font-bold leading-[17px] [overflow-wrap:anywhere]" style={{ fontSize: nameSize(team.name) }} />;
    const body = (<>
      <TeamLine name={<span className="flex w-full items-center justify-center" style={{ minHeight: screen ? nameH : 34 }}>{nameEl}</span>} manager={team.id ? managerOf(team.id) : null} />
      <span className="whitespace-nowrap text-[11.5px] leading-[15px] text-muted-foreground">{team.line ?? ""}</span>
      {screen && outcome ? <span className="mt-0.5"><OutcomePill outcome={outcome} /></span> : null}
    </>);
    const cls = "grid min-w-0 content-start justify-items-center gap-y-[2px] text-center";
    return block
      ? <button type="button" className={`group ${cls} rounded-lg`} onClick={onTeam}>{body}</button>
      : <div className={cls}>{body}</div>;
  }
  if (!screen) {
    return (
      <div className="grid min-w-0 justify-items-center gap-y-[5px] text-center" style={{ gridTemplateRows: "36px 34px 16px" }}>
        <Avatar teamId={team.id} text={initials(team.name)} src={team.logo ?? null} size={36} title={team.name} />
        <div className="flex h-[34px] w-full items-center justify-center">
          <TeamName name={team.name} tone={tone} onClick={onTeam} className="font-bold leading-[17px] [overflow-wrap:anywhere]" style={{ fontSize: nameSize(team.name) }} />
        </div>
        <span className="whitespace-nowrap text-[11.5px] leading-4 text-muted-foreground">{team.line ?? ""}</span>
      </div>
    );
  }
  const block = tapBlock && !!onTeam;
  const body = (<>
    <Avatar teamId={team.id} text={initials(team.name)} src={team.logo ?? null} size={36} title={team.name} />
    <div className="flex w-full items-center justify-center" style={{ height: nameH }}>
      {block
        ? <span className={`font-bold leading-[17px] [overflow-wrap:anywhere] group-hover:underline ${toneText(tone)}`} style={{ fontSize: nameSize(team.name) }}>{team.name}</span>
        : <TeamName name={team.name} tone={tone} onClick={onTeam} className="font-bold leading-[17px] [overflow-wrap:anywhere]" style={{ fontSize: nameSize(team.name) }} />}
    </div>
    <span className="whitespace-nowrap text-[11.5px] leading-[15px] text-muted-foreground">{team.line ?? ""}</span>
    {outcome ? <span className="mt-0.5"><OutcomePill outcome={outcome} /></span> : <span />}
  </>);
  const cls = "grid min-w-0 justify-items-center gap-y-[2px] text-center";
  const rows = { gridTemplateRows: `36px ${nameH}px 15px auto` };
  // Points screen: the whole team block opens that team's box score.
  return block
    ? <button type="button" className={`group ${cls} rounded-lg`} style={rows} onClick={onTeam}>{body}</button>
    : <div className={cls} style={rows}>{body}</div>;
}

export function MatchupHead({ left, right, leftScore, rightScore, status, ties = 0, live, screen = false, outcomes = null, pills = false, onTeam, under, tapBlock = false }: {
  left: PhoneMatchupTeam;
  /** null = a bye week. */
  right: PhoneMatchupTeam | null;
  leftScore: string;
  rightScore: string;
  /** "Final", "Live", "Preview" or a day. */
  status: string;
  ties?: number;
  /** Shown in place of the status while a live feed is connected (the badge says Live itself; L16, Oct 11 2026). */
  live?: ReactNode;
  /** The matchup screen's tighter head; the card's spacing otherwise. */
  screen?: boolean;
  /** Screen: each side's result (sideOutcome); the loser's number goes gray. */
  outcomes?: { left: MatchupOutcome | null; right: MatchupOutcome | null } | null;
  /** Screen, one-win leagues (h2hMode most_categories): the result pill under each record. */
  pills?: boolean;
  /** Screen: a team name opens that team. */
  onTeam?: { left?: () => void; right?: () => void };
  /** Under the score, above the status (the points screen's day row). */
  under?: ReactNode;
  /** Screen: the whole team block opens the team (the points screen's box score view). */
  tapBlock?: boolean;
}) {
  const size = scoreSize(leftScore, rightScore);
  // The screen's name box is one line when both names fit on one (16 characters at 14.5px), else two.
  const nameH = left.name.length <= 16 && (right?.name.length ?? 0) <= 16 ? 18 : 34;
  // The losing number reads gray on the screen; the card keeps both team colors.
  const grayL = screen && outcomes?.left === "loss", grayR = screen && outcomes?.right === "loss";
  return (
    <div className={`grid gap-x-1 ${screen ? "items-start px-2.5 pb-1 pt-3.5" : "items-center"}`} style={{ gridTemplateColumns: `minmax(0,1fr) ${size <= 30 ? 124 : screen ? 112 : 104}px minmax(0,1fr)` }}>
      <TeamBlock team={left} tone="left" screen={screen} nameH={nameH} outcome={pills ? outcomes?.left : null} onTeam={onTeam?.left} tapBlock={tapBlock} />
      {right ? (
        <div className={`flex flex-col items-center gap-1 ${screen ? "pt-1.5" : ""}`}>
          {/* The score centers as one unit ("12 - 5"), not on the dash, so a two-digit side
              doesn't pull it off the card's center line or away from the status under it.
              */}
          <div className="flex max-w-full items-center justify-center gap-1.5 whitespace-nowrap font-display leading-[0.9] tabular-nums">
            <span className={grayL ? "text-muted-foreground/45" : "text-secondary"} style={{ fontSize: size }}>{leftScore || "-"}</span>
            <span className={screen ? "text-[28px] text-muted-foreground/40" : "text-[30px] text-muted-foreground/50"}>-</span>
            <span className={grayR ? "text-muted-foreground/45" : "text-primary"} style={{ fontSize: size }}>{rightScore || "-"}</span>
          </div>
          {under}
          <span className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">{live ?? status}{tieText(ties)}</span>
        </div>
      ) : <div className="text-center text-[13px] text-muted-foreground">Bye</div>}
      {right ? <TeamBlock team={right} tone="right" screen={screen} nameH={nameH} outcome={pills ? outcomes?.right : null} onTeam={onTeam?.right} tapBlock={tapBlock} /> : <span />}
    </div>
  );
}

/** Desktop: badge, name and record a side (the right side mirrored), the score and status in a fixed center column. */
export function MatchupHeadDesk({ left, right, leftScore, rightScore, status, ties = 0, live, outcomes = null, pills = false, onTeam, under, boxLink = false }: {
  left: PhoneMatchupTeam;
  right: PhoneMatchupTeam | null;
  leftScore: string;
  rightScore: string;
  status: string;
  ties?: number;
  live?: ReactNode;
  outcomes?: { left: MatchupOutcome | null; right: MatchupOutcome | null } | null;
  pills?: boolean;
  onTeam?: { left?: () => void; right?: () => void };
  /** Under the score, above the status (the points screen's day row). */
  under?: ReactNode;
  /** Points screen: "Box Score ›" under each record, and the whole team block opens that team's box score. */
  boxLink?: boolean;
}) {
  const { marks, managerOf } = useTeamMarks();
  const circles = marks === "avatar";
  const side = (team: PhoneMatchupTeam, tone: "left" | "right", outcome: MatchupOutcome | null | undefined, open?: () => void) => {
    const block = boxLink && !!open;
    const nameCls = `block text-[17px] font-extrabold leading-tight [overflow-wrap:anywhere] ${tone === "right" ? "ml-auto text-right" : "text-left"}`;
    const nameEl = block ? <span className={`${nameCls} ${toneText(tone)}`}>{team.name}</span> : <TeamName name={team.name} tone={tone} onClick={open} className={nameCls} />;
    const body = (<>
      {circles && <Avatar teamId={team.id} text={initials(team.name)} src={team.logo ?? null} size={46} title={team.name} />}
      <div className="min-w-0">
        {/* The synced league look (slice A1, Nov 22 2026): no circle, the manager under the name. */}
        {circles ? nameEl : <TeamLine name={nameEl} manager={team.id ? managerOf(team.id) : null} />}
        <div className={`flex flex-wrap items-center gap-1.5 text-[12.5px] text-muted-foreground ${tone === "right" ? "justify-end" : ""}`}>
          <span>{team.line ?? ""}</span>
          {outcome && <OutcomePill outcome={outcome} />}
        </div>
        {block && <div className={`mt-0.5 text-[11.5px] font-bold text-primary ${tone === "right" ? "text-right" : "text-left"}`}>Box Score ›</div>}
      </div>
    </>);
    const cls = `flex min-w-0 items-center gap-3 px-2.5 py-1.5 ${tone === "right" ? "flex-row-reverse text-right" : ""}`;
    return block
      ? <button type="button" className={`${cls} ${tone === "right" ? "justify-self-end" : "justify-self-start"} rounded-[10px] hover:bg-card`} onClick={open}>{body}</button>
      : <div className={cls}>{body}</div>;
  };
  return (
    <div className="grid items-center border-b border-border px-10 pb-2.5 pt-4" style={{ gridTemplateColumns: "minmax(0,1fr) 260px minmax(0,1fr)" }}>
      {side(left, "left", pills ? outcomes?.left : null, onTeam?.left)}
      {right ? (
        <div className="flex flex-col items-center gap-1">
          <div className="flex items-center gap-1.5 whitespace-nowrap font-display text-[52px] leading-[0.9] tabular-nums">
            <span className={outcomes?.left === "loss" ? "text-muted-foreground/45" : "text-secondary"}>{leftScore || "-"}</span>
            <span className="text-[28px] text-muted-foreground/40">-</span>
            <span className={outcomes?.right === "loss" ? "text-muted-foreground/45" : "text-primary"}>{rightScore || "-"}</span>
          </div>
          {under}
          <span className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">{live ?? status}{tieText(ties)}</span>
        </div>
      ) : <div className="text-center text-[13px] text-muted-foreground">Bye</div>}
      {right ? side(right, "right", pills ? outcomes?.right : null, onTeam?.right) : <span />}
    </div>
  );
}
