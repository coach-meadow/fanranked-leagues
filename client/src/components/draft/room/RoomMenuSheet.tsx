/**
 * The phone room's Settings sheet, behind the gear
 * beside Find a Player and the ⋮ on the status strip. The strip gives its height back to the player list, so everything
 * the phone's app bar and toolbar used to carry lives here, as grouped cards: Players List (Show Stats, the Stats source,
 * Rank By, Sort By), Filters, then the Room (sound and turn alerts, who is in the room, the Pick Clock, the way back to
 * the league) and the Commissioner menu. A row with a › opens its own page in the sheet, a list with a check on the
 * current choice (Sort By as chips), with Settings to come back. Reset and Done close it. Display only.
 */
import { useState, type ReactNode } from "react";
import { Link } from "wouter";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { Switch } from "@/components/ui/switch";
import { RoomTable, usePresence } from "@/components/draft/InTheRoomCard";
import { FOCUS } from "@/pages/hosted/fun/AppShell";
import { Sheet } from "@/pages/hosted/fun/Sheet";
import type { FilterToggle } from "./LiveStatsTable";
import type { RoomRankBy } from "./rankBy";
import type { StatSource, StatSourceOption } from "@shared/mockDraft/statsTable";
import { TurnAlertsPanel } from "./TurnAlertsMenu";
import { PickClockCard, usePickTimes, type PickTimesSource } from "./PickClockCard";

const HEAD = "m-0 mb-1.5 px-1 font-display text-[19px] font-normal leading-none text-[#16264A] dark:text-foreground";
const CARD = "flex-none overflow-hidden rounded-xl border border-[#E3E7EE] bg-background dark:border-border";
const ROW = "flex min-h-12 w-full items-center gap-2 border-t border-[#EEF1F5] px-3.5 text-left text-[15px] font-semibold text-[#132640] no-underline first:border-t-0 dark:border-border dark:text-foreground";
const VALUE = "ml-auto min-w-0 text-right text-[14px] font-medium text-muted-foreground";

/** What the page knows and the room does not. */
export interface RoomMenuInfo {
  title: string;
  /** The league page, or null when the draft has no league. */
  backHref: string | null;
  /** The admin's view pill, when an admin is looking in. */
  badge?: ReactNode;
  draftId: string;
  /** Opens the Commissioner sheet (CommishDraftSheet.tsx); null for everyone else. */
  onCommish: (() => void) | null;
  /** Once the draft starts: the draft whose Pick Clock to show. */
  pickTimes?: PickTimesSource | null;
}

/** Sort By's page: Rank (the room's order) and each side's categories as chips. */
export interface SortByMenu {
  /** The sort key now: "rank", or a stat's (statsTable.ts statSortKey). */
  value: string;
  /** What the row says it is sorted by now ("Rank", "HR"). */
  label: string;
  groups: readonly { label: string; items: readonly { key: string; label: string }[] }[];
  onPick: (key: string) => void;
}

type Page = "stats" | "rank" | "sort" | "room" | "clock" | `group:${string}`;

/** A row that opens a page: its name, what it is set to, and the ›. */
function PageRow({ label, value, onOpen, testId }: { label: string; value?: ReactNode; onOpen: () => void; testId: string }) {
  return (
    <button type="button" onClick={onOpen} className={cn(ROW, FOCUS)} data-testid={testId}>
      <span>{label}</span>
      {value != null && <span className={VALUE}>{value}</span>}
      <ChevronRight className={cn("h-[18px] w-[18px] flex-none text-muted-foreground", value == null && "ml-auto")} aria-hidden />
    </button>
  );
}

function SwitchRow({ label, on, onToggle, testId }: { label: string; on: boolean; onToggle: () => void; testId: string }) {
  return (
    <label className={cn(ROW, "cursor-pointer")}>
      <span>{label}</span>
      <Switch checked={on} onCheckedChange={onToggle} className="ml-auto" data-no-touch-target data-testid={testId} />
    </label>
  );
}

/** A page's list: one row a choice, a green check on the current one. */
function ChoiceList({ items, onPick, testId }: { items: readonly { key: string; label: string; on: boolean }[]; onPick: (key: string) => void; testId: string }) {
  return (
    <div className={CARD} role="radiogroup" data-testid={testId}>
      {items.map((o) => (
        <button key={o.key} type="button" role="radio" aria-checked={o.on} onClick={() => onPick(o.key)} className={cn(ROW, FOCUS, !o.on && "font-medium")} data-testid={`${testId}-${o.key}`}>
          <span>{o.label}</span>
          {o.on && <Check className="ml-auto h-5 w-5 flex-none text-primary" strokeWidth={2.4} aria-hidden />}
        </button>
      ))}
    </div>
  );
}

/** The filters a room groups under one row (the age chips: Age, with Any Age for none on). */
function filterGroups(toggles: readonly FilterToggle[]): { label: string; none: string; items: FilterToggle[] }[] {
  const out: { label: string; none: string; items: FilterToggle[] }[] = [];
  for (const t of toggles) {
    if (!t.group) continue;
    const g = out.find((x) => x.label === t.group);
    if (g) g.items.push(t); else out.push({ label: t.group, none: t.groupNone ?? "Off", items: [t] });
  }
  return out;
}

export function RoomMenuSheet({ info, sound, alerts, stats, rank = null, toggles, show = null, sort = null, onReset, onClose }: {
  info: RoomMenuInfo;
  sound: { on: boolean; onToggle: () => void };
  /** The viewer has a team, so turn alerts mean something. */
  alerts: boolean;
  /** The Stats menu; null while the room has no stats. */
  stats: { options: readonly StatSourceOption[]; source: StatSource; onSource: (s: StatSource) => void; loading: boolean } | null;
  /** The manager's Rank By; null in a room without it. */
  rank?: RoomRankBy | null;
  /** The filters: a toggle with a `group` joins its group's page (Age), the rest are switches. */
  toggles: readonly FilterToggle[];
  /** Show Stats: each row's line under it on the phone's list; null where the list has none. */
  show?: { on: boolean; onToggle: () => void } | null;
  /** Sort By; null where the list has no stat sort. */
  sort?: SortByMenu | null;
  /** Reset: the Players List and the filters back to where they start. */
  onReset?: () => void;
  onClose: () => void;
}) {
  const [page, setPage] = useState<Page | null>(null);
  const teams = usePresence(info.draftId, true);
  const here = teams.filter((t) => t.present).length;
  const clock = usePickTimes(info.pickTimes);
  const switches = toggles.filter((t) => !t.group);
  const groups = filterGroups(toggles);
  const sourceLabel = stats?.options.find((o) => o.key === stats.source)?.label ?? "";
  const rankLabel = rank?.options.find((o) => o.key === rank.value)?.label ?? "";
  const pageTitle: Record<string, string> = { stats: "Stats", rank: "Rank By", sort: "Sort By", room: "In the Room", clock: "Pick Clock" };
  const title = page ? pageTitle[page] ?? page.slice("group:".length) : "Settings";

  const body = () => {
    if (page === "stats" && stats) {
      return <ChoiceList testId="settings-stats" items={stats.options.map((o) => ({ key: o.key, label: o.label, on: o.key === stats.source }))} onPick={(k) => { stats.onSource(k as StatSource); setPage(null); }} />;
    }
    if (page === "rank" && rank) {
      return <ChoiceList testId="settings-rank" items={rank.options.map((o) => ({ key: o.key, label: o.label, on: o.key === rank.value }))} onPick={(k) => { rank.onChange(k as RoomRankBy["value"]); setPage(null); }} />;
    }
    if (page === "sort" && sort) {
      const chip = (key: string, label: string) => {
        const on = key === sort.value;
        return (
          <button key={key} type="button" aria-pressed={on} onClick={() => { sort.onPick(key); setPage(null); }}
            className={cn("h-11 min-w-[52px] flex-none rounded-lg px-3 text-[14px] font-bold", FOCUS, on ? "bg-primary text-primary-foreground" : "bg-[#E9EDF3] text-[#16264A] dark:bg-muted dark:text-foreground")}
            data-testid={`settings-sort-${key}`}>{label}</button>
        );
      };
      return (
        <div className="space-y-4" data-testid="settings-sort">
          <div className="flex flex-wrap gap-2">{chip("rank", "Rank")}</div>
          {sort.groups.map((g) => (
            <section key={g.label}>
              <h3 className={HEAD}>{g.label}</h3>
              <div className="flex flex-wrap gap-2">{g.items.map((i) => chip(i.key, i.label))}</div>
            </section>
          ))}
        </div>
      );
    }
    const group = page?.startsWith("group:") ? groups.find((g) => `group:${g.label}` === page) : null;
    if (group) {
      const onNow = group.items.find((t) => t.on) ?? null;
      return (
        <ChoiceList testId="settings-group" items={[{ key: "", label: group.none, on: !onNow }, ...group.items.map((t) => ({ key: t.key, label: t.label, on: t.on }))]}
          onPick={(k) => {
            const want = group.items.find((t) => t.key === k) ?? null;
            if (want !== onNow) (want ?? onNow)?.onToggle();
            setPage(null);
          }} />
      );
    }
    if (page === "room") return <div className={cn(CARD, "px-3 py-1")}><RoomTable teams={teams} /></div>;
    if (page === "clock" && clock) return <PickClockCard clock={clock} bare />;
    return (
      <div className="flex flex-col gap-5">
        {info.badge}
        {stats && (
          <section>
            <h3 className={HEAD}>Players List</h3>
            <div className={CARD}>
              {show && <SwitchRow label="Show Stats" on={show.on} onToggle={show.onToggle} testId="settings-show-stats" />}
              <PageRow label="Stats" value={sourceLabel} onOpen={() => setPage("stats")} testId="select-stat-source" />
              {rank && <PageRow label="Rank By" value={rankLabel} onOpen={() => setPage("rank")} testId="select-rank-by" />}
              {sort && <PageRow label="Sort By" value={sort.label} onOpen={() => setPage("sort")} testId="select-sort-by" />}
            </div>
          </section>
        )}
        {(switches.length > 0 || groups.length > 0) && (
          <section>
            <h3 className={HEAD}>Filters</h3>
            <div className={CARD}>
              {switches.map((t) => <SwitchRow key={t.key} label={t.label} on={t.on} onToggle={t.onToggle} testId={t.testId} />)}
              {groups.map((g) => <PageRow key={g.label} label={g.label} value={g.items.find((t) => t.on)?.label ?? g.none} onOpen={() => setPage(`group:${g.label}`)} testId={`settings-group-${g.label}`} />)}
            </div>
          </section>
        )}
        <section>
          <h3 className={HEAD}>Room</h3>
          <div className={CARD}>
            <SwitchRow label="Sound" on={sound.on} onToggle={sound.onToggle} testId="settings-sound" />
            {teams.length > 0 && <PageRow label="In the Room" value={`${here} of ${teams.length}`} onOpen={() => setPage("room")} testId="settings-in-room" />}
            {clock && <PageRow label="Pick Clock" onOpen={() => setPage("clock")} testId="settings-pick-clock" />}
            {info.backHref && (
              <Link href={info.backHref} className={cn(ROW, FOCUS)} data-testid="room-menu-back">
                <span>Back to League</span><ChevronRight className="ml-auto h-[18px] w-[18px] flex-none text-muted-foreground" aria-hidden />
              </Link>
            )}
          </div>
          {alerts && <div className={cn(CARD, "mt-3 px-3.5 py-3")}><TurnAlertsPanel phone /></div>}
        </section>
        {info.onCommish && (
          <section>
            <h3 className={HEAD}>Commissioner</h3>
            <div className={CARD}><PageRow label="Commissioner Menu" onOpen={info.onCommish} testId="room-menu-commish" /></div>
          </section>
        )}
        <div className="flex gap-2.5">
          {onReset && <button type="button" onClick={onReset} className={cn("h-12 flex-1 rounded-lg border-[1.5px] border-[#16264A] text-[15px] font-bold text-[#16264A] dark:border-foreground dark:text-foreground", FOCUS)} data-testid="settings-reset">Reset</button>}
          <button type="button" onClick={onClose} className={cn("h-12 flex-1 rounded-lg bg-primary text-[15px] font-bold text-primary-foreground", FOCUS)} data-testid="settings-done">Done</button>
        </div>
      </div>
    );
  };

  return (
    <Sheet title={title} onClose={onClose}>
      <div className="pb-2" data-testid="room-menu" data-page={page ?? "settings"}>
        {page && (
          <button type="button" onClick={() => setPage(null)} className={cn("mb-3 inline-flex min-h-11 items-center gap-1 text-[15px] font-semibold text-primary", FOCUS)} data-testid="settings-back">
            <ChevronLeft className="h-5 w-5" aria-hidden />Settings
          </button>
        )}
        {body()}
      </div>
    </Sheet>
  );
}
