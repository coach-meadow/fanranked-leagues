/**
 * The Team tab's two sheets in the hosted phone look: Team Settings, opened by the control bar's gear and by the title bar's settings button on the Team tab, and
 * Stat Range, opened by the bar's range button. Every control runs today's handler from the day view (dayModel.ts):
 * the range, Start Active, Auto-Start Daily, the offseason's Values and Read; Player Rows and Share Card are View
 * Settings' own (usePlayerRows, ShareCardButton). Each group carries its words behind an (i).
 */
import type { ReactNode } from "react";
import { AUTO_START_HINT } from "@shared/hosted/rules";
import { VALUE_VIEWS, VALUE_VIEW_COPY, type ValueView } from "@shared/baseball/valueViews";
import { usePlayerRows, type PlayerRows } from "../../../fun/viewPrefs";
import { ShareCardButton } from "../../../fun/InviteSheet";
import { HAS_SHARE_CARDS } from "@/lib/sitePages";
import { usePress } from "../../../fun/usePress";
import { isProjChoice, phoneDefaultRange } from "../../../fun/teamRange";
import { Seg } from "../../primitives/HostedKit";
import { InfoTap } from "../../primitives/InfoTap";
import { HostedSheet } from "../../shell/HostedSheet";
import { SHARE_CARD_HINT } from "../../shell/viewSettingsContext";
import { HostedIcon } from "../../icons";
import type { HostedDayModel } from "./dayModel";

const RANGE_HINT = "Stats ranges read real lines for the days you pick. Projected ranges read the projections. Totals and the Total row follow the range.";
const START_HINT = "Moves bench players who have a game into open starting spots, for the day in view.";
const ROWS_HINT = "This setting changes the Players tab only. Detailed: three lines a player (name, team and position; rank and value; the stat line). Compact: one row a player that you swipe sideways.";
const VALUES_HINT = "Earned: what each player's last season was worth in this league's dollars. Projected: The projected value for next season.";
const READ_HINT = VALUE_VIEWS.map((v) => `${VALUE_VIEW_COPY[v].label}: ${VALUE_VIEW_COPY[v].note}`).join(" ");

/** One settings group: its label with the (i), then the control. */
function Group({ label, hint, children }: { label: string; hint: string; children: ReactNode }) {
  return (
    <div className="tsg">
      <div className="tsg-h"><span>{label}</span><InfoTap title={label} text={hint} /></div>
      {children}
    </div>
  );
}

/** Start Active, busy while the write runs (today's handler). */
function StartActiveButton({ onClick }: { onClick: () => unknown }) {
  const { busy, press } = usePress(onClick);
  return <button type="button" className="btn navy full" onClick={press} disabled={busy} aria-busy={busy || undefined}><HostedIcon name="fill" size="s" /> Start Active</button>;
}

/** The range as two switches: Stats or Projected, then that group's choices by their short names. */
function RangeSwitches({ m }: { m: HostedDayModel }) {
  const proj = isProjChoice(m.span);
  const [stats, projected] = m.rangeGroups;
  const group = proj ? projected : stats;
  return (
    <>
      <Seg items={[{ id: "stats", label: "Stats" }, { id: "proj", label: "Projected" }]} active={proj ? "proj" : "stats"}
        onChange={(k) => { if ((k === "proj") !== proj) m.setSpan(k === "proj" ? projected.options[0].value : phoneDefaultRange(m.offseason)); }} />
      <Seg items={group.options.map((o) => ({ id: o.value, label: o.short }))} active={m.span} onChange={m.setSpan} style={{ marginTop: 8 }} />
    </>
  );
}

/** Offseason Mode's Values (Earned or Projected) and, for an earned season, its read (Gross, Rate or Net). */
function ValueGroups({ m }: { m: HostedDayModel }) {
  const kind = m.values.choice ?? m.seasonValue?.kind ?? (isProjChoice(m.span) ? "projected" : "earned");
  return (
    <>
      <Group label="Values" hint={VALUES_HINT}>
        <Seg items={[{ id: "earned", label: "Earned" }, { id: "projected", label: "Projected" }]} active={kind} onChange={(v) => m.values.set(v as "earned" | "projected")} />
      </Group>
      {kind === "earned" && (
        <Group label="Read" hint={READ_HINT}>
          <Seg items={VALUE_VIEWS.map((v) => ({ id: v, label: VALUE_VIEW_COPY[v].label }))} active={m.read.view} onChange={(v) => m.read.set(v as ValueView)} />
        </Group>
      )}
    </>
  );
}

/** The range's (i): what the ranges read, then what the numbers on screen cover (the line the bar shortens to dates). */
const rangeHint = (m: HostedDayModel) => (m.cover ? `${RANGE_HINT} ${m.cover}` : RANGE_HINT);

/** Team Settings: Range, Start Active and Auto-Start Daily (in season) or Values and Read (offseason), Player Rows, Share Card. */
export function TeamSettingsSheet({ m, onClose }: { m: HostedDayModel; onClose: () => void }) {
  const [rows, setRows] = usePlayerRows();
  const start = !m.offseason ? m.tables?.onStartActive : undefined;
  return (
    <HostedSheet title="Team Settings" onClose={onClose} testId="hosted-team-settings" foot={<button type="button" className="btn full" onClick={onClose}>Done</button>}>
      <Group label="Range" hint={rangeHint(m)}><RangeSwitches m={m} /></Group>
      {m.offseason ? <ValueGroups m={m} /> : (
        <>
          {start && <Group label="Start Active" hint={START_HINT}><StartActiveButton onClick={start} /></Group>}
          {m.autoStart && (
            <Group label="Auto-Start Daily" hint={AUTO_START_HINT}>
              <Seg items={[{ id: "off", label: "Off" }, { id: "on", label: "On" }]} active={m.autoStart.on ? "on" : "off"} onChange={(v) => { if (!m.autoStart!.busy && (v === "on") !== m.autoStart!.on) m.autoStart!.set(v === "on"); }} />
            </Group>
          )}
        </>
      )}
      <Group label="Player Rows" hint={ROWS_HINT}>
        <Seg items={[{ id: "detailed", label: "Detailed" }, { id: "compact", label: "Compact" }]} active={rows} onChange={(v) => setRows(v as PlayerRows)} />
      </Group>
      {HAS_SHARE_CARDS && <Group label="Share Card" hint={SHARE_CARD_HINT}>
        <ShareCardButton leagueId={m.leagueId} date={m.date} className="btn out full" label="Share Card" />
      </Group>}
    </HostedSheet>
  );
}

/** Stat Range: every choice in two columns, Stats and Projected, the one on screen checked; the offseason adds Values. */
export function StatRangeSheet({ m, onClose }: { m: HostedDayModel; onClose: () => void }) {
  return (
    <HostedSheet title="Stat Range" onClose={onClose} testId="hosted-stat-range">
      <div className="rl">
        {m.rangeGroups.map((g) => (
          <div key={g.label} className="rl-c">
            <span className="rl-h">{g.label}</span>
            {g.options.map((o) => (
              <button key={o.value} type="button" className={o.value === m.span ? "opt2 on" : "opt2"} aria-pressed={o.value === m.span} onClick={() => { m.setSpan(o.value); onClose(); }}>
                <span>{o.label}</span>{o.value === m.span && <HostedIcon name="check" size="s" />}
              </button>
            ))}
          </div>
        ))}
      </div>
      {m.offseason && <div className="tsg-pad"><ValueGroups m={m} /></div>}
    </HostedSheet>
  );
}
