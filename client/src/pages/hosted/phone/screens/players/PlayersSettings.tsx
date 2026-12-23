/**
 * Players Settings in the hosted phone look: opened by the title bar's settings button and by the settings line over the list. Stats (the range), Value
 * (Gross, Rate or Net; a points league says Pts), MLB Team, Pool and Sort By, each with its words behind an (i). MLB
 * Team and Sort By open their own sheet and come back here. Player Rows is not here: B1b rows are the Players tab's rows.
 * Every choice runs through the screen's handlers; nothing is decided here.
 */
import type { ReactNode } from "react";
import { VALUE_VIEWS, VALUE_VIEW_COPY, type ValueView } from "@shared/baseball/valueViews";
import type { QuickPool, QuickRange, QuickRangeKey } from "@shared/hosted/playersQuickViews";
import { Seg } from "../../primitives/HostedKit";
import { InfoTap } from "../../primitives/InfoTap";
import { HostedSheet } from "../../shell/HostedSheet";
import { HostedIcon } from "../../icons";

const RANGE_HINT = "Season reads his whole line. Last 30, 14 and 7 Days read the scoring ledger for those days, ending on the league's today.";
const READ_HINT = VALUE_VIEWS.map((v) => `${VALUE_VIEW_COPY[v].label}: ${VALUE_VIEW_COPY[v].note}`).join(" ");
const POINTS_READ_HINT = "A points league ranks players by fantasy points under its own scoring, so there is no Gross, Rate or Net here.";
const POOL_HINT = "Prospects has its own tab. IL lists unrostered players on the injured list.";
const SORT_HINT = "Rank is the board's own order. Any stat head sorts too; tap it again to flip.";

export type PlayersSheet = "view" | "team" | "sort";
export interface SortChoice { key: string; label: string }

/** One settings group: its label with the (i) when it has words, an optional link at the right, then the control. */
function Group({ label, hint, right, children }: { label: string; hint?: string; right?: ReactNode; children: ReactNode }) {
  return (
    <div className="tsg">
      <div className="tsg-h"><span>{label}</span>{hint && <InfoTap title={label} text={hint} />}{right}</div>
      {children}
    </div>
  );
}

/** A choice list (one or two columns); a choice that cannot be picked says why where the check would sit. */
function Options({ items, on, onPick, two }: { items: { key: string; label: string; disabled?: boolean; note?: string | null }[]; on: string; onPick: (k: string) => void; two?: boolean }) {
  return (
    <div className={two ? "ol two" : "ol"}>
      {items.map((o) => (
        <button key={o.key} type="button" className={o.key === on ? "opt2 on" : "opt2"} aria-pressed={o.key === on} disabled={o.disabled} onClick={() => onPick(o.key)}>
          <span>{o.label}</span>
          {o.note ? <i className="on2">{o.note}</i> : o.key === on && <HostedIcon name="check" size="s" />}
        </button>
      ))}
    </div>
  );
}

/** A select button that opens a child sheet. */
function SelButton({ value, label, onClick }: { value: string; label: string; onClick: () => void }) {
  return <button type="button" className="sel" aria-label={label} aria-haspopup="dialog" onClick={onClick}><b>{value}</b><span className="end"><HostedIcon name="down" size="s" /></span></button>;
}

export interface PlayersSettingsProps {
  sheet: PlayersSheet;
  setSheet: (s: PlayersSheet | null) => void;
  ranges: QuickRange[]; range: QuickRangeKey; onRange: (r: QuickRangeKey) => void;
  /** Null in a points league (Pts, no reads). */
  read: ValueView | null; onRead: (v: ValueView) => void;
  teams: string[]; team: string; onTeam: (t: string) => void;
  /** Null where the board has no pools (a playoff league's field is its own pool). */
  pool: QuickPool | null; onPool: (p: QuickPool) => void;
  sorts: SortChoice[]; sortKey: string | null; onSort: (key: string | null) => void;
}

/** The open sheet: Players Settings, or its MLB Team or Sort By child. */
export function PlayersSettings(p: PlayersSettingsProps) {
  const back = () => p.setSheet("view");
  const sortName = p.sorts.find((s) => s.key === p.sortKey)?.label ?? "Rank";
  if (p.sheet === "team") {
    return (
      <HostedSheet title="MLB Team" onClose={back} testId="hosted-players-team">
        <div className="plset">
          <Options two items={[{ key: "", label: "Any Club" }, ...p.teams.map((t) => ({ key: t, label: t }))]} on={p.team} onPick={(t) => { p.onTeam(t); back(); }} />
        </div>
      </HostedSheet>
    );
  }
  if (p.sheet === "sort") {
    return (
      <HostedSheet title="Sort By" onClose={back} testId="hosted-players-sort">
        <div className="plset">
          <Group label="Sort By" hint={SORT_HINT} right={p.sortKey ? <button type="button" className="link sm2" onClick={() => { p.onSort(null); back(); }}>Reset</button> : null}>
            <Options two items={[{ key: "", label: "Rank" }, ...p.sorts.filter((s) => s.key !== "")]} on={p.sortKey ?? ""} onPick={(k) => { p.onSort(k || null); back(); }} />
          </Group>
        </div>
      </HostedSheet>
    );
  }
  return (
    <HostedSheet title="Players Settings" onClose={() => p.setSheet(null)} testId="hosted-players-settings" foot={<button type="button" className="btn full" onClick={() => p.setSheet(null)}>Done</button>}>
      <div className="plset">
        <Group label="Stats" hint={RANGE_HINT}>
          <Options two items={p.ranges} on={p.range} onPick={(k) => p.onRange(k as QuickRangeKey)} />
        </Group>
        {p.read
          ? <Group label="Value" hint={READ_HINT}><Seg items={VALUE_VIEWS.map((v) => ({ id: v, label: VALUE_VIEW_COPY[v].label }))} active={p.read} onChange={(v) => p.onRead(v as ValueView)} /></Group>
          : <Group label="Value" hint={POINTS_READ_HINT}><div className="onl" style={{ padding: 0 }}>Points League: Pts</div></Group>}
        <Group label="MLB Team"><SelButton value={p.team || "Any Club"} label="MLB Team" onClick={() => p.setSheet("team")} /></Group>
        {p.pool && (
          <Group label="Pool" hint={POOL_HINT}>
            <Seg items={[{ id: "mlb", label: "MLB" }, { id: "il", label: "IL" }, { id: "all", label: "Everyone" }]} active={p.pool === "minors" ? "mlb" : p.pool} onChange={(v) => p.onPool(v as QuickPool)} />
          </Group>
        )}
        <Group label="Sort By" hint={SORT_HINT}><SelButton value={sortName} label="Sort By" onClick={() => p.setSheet("sort")} /></Group>
      </div>
    </HostedSheet>
  );
}
