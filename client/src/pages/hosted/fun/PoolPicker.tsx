/**
 * Player pool picker: the four-way choice (All of
 * MLB, American League, National League, Custom Teams) and, for Custom, the
 * 30-club grid by division with a shortcut per division. Shared by the setup
 * wizard's Rosters step and the Settings editor's Player Pool section.
 */
import { MLB_DIVISIONS } from "@shared/constants/mlbTeamFilter";
import { POOL_MODES, POOL_MODE_LABELS, POOL_MODE_DESC, canonicalMlbTeam, type PoolMode } from "@shared/hosted/playerPool";
import { FIELD_LABEL } from "./settingsRows";
import { PickCard, PickCards } from "./PickCard";

export interface PoolChoice { mode: PoolMode; teams: string[] }

/** MLB_DIVISIONS spells the White Sox CHW; players.team says CWS. Canonicalize once. */
const DIVISIONS = MLB_DIVISIONS.map((d) => ({ label: d.label, teams: d.teams.map((t) => ({ abbr: canonicalMlbTeam(t.abbr) ?? t.abbr, name: t.name })) }));

/**
 * The four pool modes as the same radio cards as the roster shape and Roster Deadline choices (W109). Columns follow
 * the group's own width: two across in the setup wizard's column, four on a wide League Settings page.
 */
export function PoolModeCards({ value, onChange, cols = 4 }: { value: PoolMode; onChange: (m: PoolMode) => void; cols?: 2 | 4 }) {
  return (
    <PickCards label="Player Pool" cols={cols}>
      {POOL_MODES.map((m) => <PickCard key={m} on={value === m} title={POOL_MODE_LABELS[m]} desc={POOL_MODE_DESC[m]} onClick={() => onChange(m)} />)}
    </PickCards>
  );
}

/** The 30-club grid, one column per division, with a shortcut that picks or clears a whole division. */
export function PoolTeamGrid({ teams, onChange }: { teams: string[]; onChange: (teams: string[]) => void }) {
  const set = new Set(teams);
  const flip = (abbr: string) => { const next = new Set(set); if (next.has(abbr)) next.delete(abbr); else next.add(abbr); onChange(Array.from(next)); };
  const division = (abbrs: string[]) => {
    const all = abbrs.every((a) => set.has(a));
    const next = new Set(set);
    for (const a of abbrs) { if (all) next.delete(a); else next.add(a); }
    onChange(Array.from(next));
  };
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {DIVISIONS.map((d) => {
        const abbrs = d.teams.map((t) => t.abbr);
        const all = abbrs.every((a) => set.has(a));
        return (
          <div key={d.label} className="rounded-md border border-border p-2">
            <div className="mb-1.5 flex items-center justify-between">
              <span className={FIELD_LABEL}>{d.label}</span>
              <button type="button" aria-label={`${all ? "Clear" : "Pick all"} ${d.label}`} onClick={() => division(abbrs)} className="text-[12px] font-semibold text-primary">{all ? "Clear" : "Pick All"}</button>
            </div>
            <div className="grid gap-1">
              {d.teams.map((t) => (
                <label key={t.abbr} className={`flex h-8 cursor-pointer items-center justify-between rounded px-2 text-[12px] ${set.has(t.abbr) ? "bg-primary/10 font-semibold" : ""}`}>
                  <span>{t.name}</span>
                  <span className="flex items-center gap-2 text-muted-foreground"><span>{t.abbr}</span><input type="checkbox" checked={set.has(t.abbr)} onChange={() => flip(t.abbr)} className="h-3.5 w-3.5" /></span>
                </label>
              ))}
            </div>
          </div>
        );
      })}
      <div className="text-[12px] text-muted-foreground sm:col-span-3">{teams.length === 0 ? "Pick at least one club." : teams.length >= 30 ? "Every club is picked; that is All of MLB." : `${teams.length} club${teams.length === 1 ? "" : "s"} picked.`}</div>
    </div>
  );
}

/** Mode cards plus the grid when Custom is on. */
export function PoolPicker({ value, onChange, cols = 4 }: { value: PoolChoice; onChange: (v: PoolChoice) => void; cols?: 2 | 4 }) {
  return (
    <div className="grid gap-3">
      <PoolModeCards value={value.mode} onChange={(mode) => onChange({ ...value, mode })} cols={cols} />
      {value.mode === "custom" && <PoolTeamGrid teams={value.teams} onChange={(teams) => onChange({ ...value, teams })} />}
    </div>
  );
}
