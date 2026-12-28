/**
 * What today's day view (fun/PlayoffDraft.tsx DayView) hands the hosted phone's Team screen when it draws the day in
 * the new look (spec block `team`): every value and handler DayView already holds for its phone body, so the date
 * row, the totals, Optimize, Start Active, the moves and the drop all run through today's code. Types only, so
 * DayView imports nothing of the phone chunk at run time.
 */
import type { ComponentType, ReactNode } from "react";
import type { PhoneBox, PhoneRow } from "../../../fun/PhoneRoster";
import type { CustomSlot, RosterSlots, SlotKey } from "@shared/hosted/rosterSlots";
import type { ShownColumn } from "../../../fun/RosterColumnCells";
import type { OverrideControl } from "../../../fun/OverrideSteps";
import type { DropForControl } from "../../../fun/AddFromTeam";
import type { AutoStartControl } from "../../../fun/ViewSettings";
import type { SeasonValuesChoice } from "@shared/hosted/teamDayRange";
import type { ValueView } from "@shared/baseball/valueViews";

export interface HostedDayRange { value: string; label: string; short: string }

/** One side of the roster (Hitters or Pitchers), as DayView builds it for today's PhoneDayTable. */
export interface HostedDaySide {
  rows: PhoneRow[];
  box: PhoneBox;
  totals: any;
}

export interface HostedDayModel {
  /** The team-day read (L/fun/team-day), or undefined while it loads. */
  d: any;
  leagueId: string;
  date: string;
  /** The day label ("Fri, Jul 10"), as today's stepper writes it. */
  dayLabel: string;
  isToday: boolean;
  onDate: (date: string) => void;
  toToday: () => void;
  prevDay: () => void;
  nextDay: () => void;
  /** Prefetch on the arrows (today's stepper intents). */
  stepIntents: { prevIntent?: any; nextIntent?: any };
  /** The Stat Range dropdown: the choice and its groups (teamRange.ts phoneRangeGroups). */
  span: string;
  setSpan: (s: string) => void;
  rangeGroups: { label: string; options: HostedDayRange[] }[];
  /** The live stream is on (today's LiveBadge). */
  live: boolean;
  /** What the numbers cover, under the date row (rangeCover), or null. */
  cover: string | null;
  /** The same cover's dates alone ("Jul 4 to Jul 10"), for the control bar's line (teamRange.rangeCoverParts). */
  coverDates: string | null;
  /** Today's notices between the date row and the totals (offseason note, week lock, team lock). */
  noticesTop: ReactNode;
  /** The team's cap line ("Used $258 of $259 · $1 Room"), or null. */
  capLine: string | null;
  /** Offseason Mode (the league's seasonMode). */
  offseason: boolean;
  /** Auto-Start Daily for the team in view (today's switch and its write), or null when it has none to set. */
  autoStart: AutoStartControl | null;
  /** Offseason Mode: which season the Rank and $ read, from team-day. */
  seasonValue: { kind: "earned" | "projected"; season: number | null } | null;
  /** Offseason Mode's Values (Earned or Projected, apart from the range); null leaves it to the range. */
  values: { choice: SeasonValuesChoice | null; set: (c: SeasonValuesChoice | null) => void };
  /** Offseason Mode's read of an earned season (Gross, Rate or Net), kept per league (useSeasonValueView). */
  read: { view: ValueView; set: (v: ValueView) => void };
  /** Today's lines between the totals and the roster (a day ahead, loading, no lineups, best ball). */
  noticesMid: ReactNode;
  /** The totals strip at the top (DayTotals' place): shown, and each side's box (labels, totals). */
  totals: { show: boolean; noLines: boolean; H: PhoneBox; P: PhoneBox };
  /** The two tables, once the day has loaded. */
  tables: null | {
    hitters: HostedDaySide;
    pitchers: HostedDaySide;
    slots: RosterSlots | null;
    canEdit: boolean;
    /** Commissioner Mode is on: the move sheet offers the Minors and IL override. */
    override: OverrideControl | null;
    moving: any | null;
    onPick: (p: any | null) => void;
    onMove: (playerId: string, slot: SlotKey | "auto", displace?: string | null) => void;
    onDrop?: (p: any) => void;
    dropFor?: DropForControl;
    nextDay: boolean;
    effectiveOn: string | null;
    custom: CustomSlot[];
    columns: ShownColumn[];
    leagueId: string;
    showPlayed: boolean;
    noTotal: boolean;
    offseason: boolean;
    seasonValue: { kind: "earned" | "projected"; season: number | null } | null;
    onStartActive?: () => unknown;
    onOptimize?: () => unknown;
    /** Today's info beside Total (it opens the Team Log), or null. */
    totalInfo: ReactNode;
  };
  /** Today's sheets and trays over the page (drop confirm, Optimize, the move prompt, the Move Tray). */
  overlays: ReactNode;
}

export type HostedDayView = ComponentType<{ m: HostedDayModel }>;
