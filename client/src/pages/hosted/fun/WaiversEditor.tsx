/**
 * Commissioner editor for waiver mode and schedule (dynasty build plan
 * 2.2): first come, FAAB, rolling list or reverse standings; run days and
 * Eastern time; post-drop waiver days; minimum bid. Same component in the
 * fun settings and the dynasty settings panel. Inside <SettingRows> each
 * field draws as a settings row with a changed-from-default dot (layout C,
 * Sep 29 2026).
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Field, Num, Toggle, ToggleChip, inputCls } from "./Sheet";
import { SettingBlock, useSettingRows } from "./settingsRows";
import { RUN_DAY_PRESETS, presetFor, daysFor } from "./waiverPresets";
import { resolveWaiverSettings, runScheduleLine, ADD_EFFECTIVE, ADD_EFFECTIVE_LABELS, FREE_AGENT_MODES, FREE_AGENT_MODE_LABELS, WAIVER_MODES, WAIVER_MODE_LABELS, PENDING_CLAIM_VIEWERS, PENDING_CLAIM_VIEWER_LABELS, INJURED_CLAIM_BLOCKS, INJURED_CLAIM_BLOCK_LABELS, MINORS_CLAIM_BLOCKS, MINORS_CLAIM_BLOCK_LABELS, DEFAULT_RUN_TIME, FAAB_BUDGET_MAX, POST_DROP_DAYS_MAX, WAIVER_WINNER_PAYS, WAIVER_WINNER_PAYS_LABELS, winnerPaysText, BID_TIE_BREAKS, BID_TIE_BREAK_LABELS, bidTieText, GROUP_ORDERS, GROUP_ORDER_LABELS, groupOrderText, type WaiverSettings } from "@shared/hosted/waivers";
import { freeAgentSystemHint, openPickupsHint, openPickupsOn, openPickupsRunDays, openPickupsUntilHint, usesFaab, DEFAULT_OPEN_UNTIL_TIME, FREE_AGENT_SYSTEMS, FREE_AGENT_SYSTEM_LABELS, OPEN_PICKUPS_AFTER_HINT, OPEN_UNTIL, OPEN_UNTIL_LABELS } from "@shared/hosted/waivers";
import { settlingClaimsNote, switchesToFirstCome, type SettlingClaims } from "@shared/hosted/waivers";
import { DAY_SHORT } from "@shared/hosted/etTime";
import { SETTINGS_HELP } from "@shared/hosted/settingsHelp";

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

/**
 * Fields the host step already shows, left out here: the setup wizard's Customize box has the run time and the hold
 *, its cards the mode, and its Roster Deadline when instant adds land (audits W054, W037).
 */
export type WaiversField = "runTime" | "postDropDays" | "mode" | "addEffective";

/**
 * `budget`: the league's FAAB budget, the most Minimum Bid may be; the FAAB budget limit when not given.
 * `omit`: fields the host step shows itself; League Settings and the fun settings pass none.
 */
/** What a switch to first come, first served does with the claims already in, before the commissioner saves it. */
function SettlingClaimsWarning({ leagueId }: { leagueId: string }) {
  const rows = useSettingRows();
  const { data } = useQuery<SettlingClaims>({ queryKey: [`/api/hosted/leagues/${leagueId}/waivers/settling`], staleTime: 0 });
  const note = settlingClaimsNote(data);
  return note ? <div role="status" className={`${rows ? "mx-3 my-2.5 " : ""}rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[12.5px] leading-snug`}>{note}</div> : null;
}

/** `saved`: the league and its waivers as last saved, so an unsaved switch to first come warns about waiting claims; the setup wizard has none. */
/** `capRoom`: bids come out of cap room (a contract league), so the winning price is his salary. */
export function WaiversEditor({ value, kind, budget, capRoom = false, omit = [], saved, onChange }: { value: Partial<WaiverSettings> | null | undefined; kind: string | null | undefined; budget?: number; capRoom?: boolean; omit?: readonly WaiversField[]; saved?: { leagueId: string; waivers: Partial<WaiverSettings> | null | undefined }; onChange: (v: WaiverSettings) => void }) {
  const w = resolveWaiverSettings({ waivers: value ?? {} }, kind);
  const d = resolveWaiverSettings({ waivers: {} }, kind);
  const rows = useSettingRows();
  const set = (patch: Partial<WaiverSettings>) => onChange({ ...w, ...patch });
  const claims = w.mode !== "continual";
  // An empty list means every day, so the first click on a day takes that one day out rather than leaving only it.
  const toggleDay = (day: number) => {
    const cur = w.runDays.length === 0 ? ALL_DAYS : w.runDays;
    const next = cur.includes(day) ? cur.filter((x) => x !== day) : [...cur, day].sort();
    set({ runDays: next.length === 7 ? [] : next });
  };
  // Usability plan piece 6: one control for the run days; the seven buttons only for a custom pattern.
  const [custom, setCustom] = useState(false);
  const preset = custom ? "custom" : presetFor(w.runDays);
  const pickPreset = (k: string) => { const days = daysFor(k); if (!days) { setCustom(true); return; } setCustom(false); set({ runDays: days }); };
  const sameDays = [...w.runDays].sort().join(",") === [...d.runDays].sort().join(",");
  const runDays = (
    <>
      <select value={preset} onChange={(e) => pickPreset(e.target.value)} className={inputCls} aria-label="Run days">{RUN_DAY_PRESETS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}</select>
      {/* A wrapping row, not seven columns: a 44px phone column cannot hold a day and its check mark (W135). */}
      {preset === "custom" && <div className="mt-2 flex flex-wrap gap-1.5">
        {DAY_SHORT.map((label, day) => { const on = w.runDays.length === 0 || w.runDays.includes(day); return (
          <ToggleChip key={day} on={on} onClick={() => toggleDay(day)}>{label}</ToggleChip>
        ); })}
      </div>}
    </>
  );
  const runLine = runScheduleLine(w);
  const showRunTime = claims && !omit.includes("runTime");
  const showPostDrop = !omit.includes("postDropDays");
  const showMinBid = usesFaab(w);
  // Free agents on their own system and open pickups after the run: offered where free agents wait
  // for the run. The setup wizard's cards own the mode and its state keeps none of these yet, so they stay off its fold.
  const freeAgentRun = claims && w.freeAgents === "claim" && !omit.includes("mode");
  const openOn = freeAgentRun && openPickupsOn(w);
  const openDays = openPickupsRunDays(w);
  // Three across only when all three show; a lone field (the wizard shows Minimum Bid alone) takes half the width.
  const tailCols = [showRunTime, showPostDrop, showMinBid].filter(Boolean).length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2";
  return (
    <div className={rows ? "" : "grid gap-4"}>
      {!omit.includes("mode") && (
        <Field label={SETTINGS_HELP.waiverMode.label} help="waiverMode" changed={w.mode !== d.mode} hint={w.mode === "continual" ? "Adds go through at once." : w.mode === "faab" ? "Blind bids from each team's season budget; the highest bid wins." : w.mode === "rolling" ? "A priority list. Each claim a team wins drops it to the bottom at once, even in the middle of a run." : "Priority follows the standings, worst team first, at every run."}>
          <select value={w.mode} onChange={(e) => set({ mode: e.target.value as any })} className={inputCls}>{WAIVER_MODES.map((m) => <option key={m} value={m}>{WAIVER_MODE_LABELS[m]}</option>)}</select>
        </Field>
      )}
      {saved && switchesToFirstCome(resolveWaiverSettings({ waivers: saved.waivers ?? {} }, kind), w) && <SettlingClaimsWarning leagueId={saved.leagueId} />}
      {claims && (
        <Field label={SETTINGS_HELP.playersNotOnWaivers.label} help="playersNotOnWaivers" changed={w.freeAgents !== d.freeAgents} hint={w.freeAgents === "instant" ? "A player nobody dropped joins the first team to add him. Only a player inside the post-drop hold is a claim." : "Every add is a claim decided at the run, even for a player nobody dropped."}>
          <select value={w.freeAgents} onChange={(e) => set({ freeAgents: e.target.value as any })} className={inputCls}>
            {FREE_AGENT_MODES.map((k) => <option key={k} value={k}>{FREE_AGENT_MODE_LABELS[k]}</option>)}
          </select>
        </Field>
      )}
      {freeAgentRun && (
        <Field label={SETTINGS_HELP.freeAgentSystem.label} help="freeAgentSystem" changed={w.freeAgentSystem !== d.freeAgentSystem} hint={freeAgentSystemHint(w)}>
          <select value={w.freeAgentSystem} onChange={(e) => set({ freeAgentSystem: e.target.value as any })} className={inputCls}>
            {FREE_AGENT_SYSTEMS.map((k) => <option key={k} value={k}>{FREE_AGENT_SYSTEM_LABELS[k]}</option>)}
          </select>
        </Field>
      )}
      {freeAgentRun && <Toggle label={SETTINGS_HELP.openPickups.label} help="openPickups" changed={w.openPickups !== d.openPickups} hint={openPickupsHint(w)} checked={w.openPickups} onChange={(v) => set({ openPickups: v })} />}
      {openOn && (
        <Field label={SETTINGS_HELP.openPickupsAfter.label} help="openPickupsAfter" changed={w.openAfterRunDay !== d.openAfterRunDay} hint={OPEN_PICKUPS_AFTER_HINT}>
          <select value={w.openAfterRunDay} onChange={(e) => set({ openAfterRunDay: Number(e.target.value) })} className={inputCls}>
            {openDays.map((day) => <option key={day} value={day}>{DAY_SHORT[day]}</option>)}
          </select>
        </Field>
      )}
      {openOn && (
        <Field label={SETTINGS_HELP.openPickupsUntil.label} help="openPickupsUntil" changed={w.openUntil !== d.openUntil} hint={openPickupsUntilHint(w.openUntil)}>
          <select value={w.openUntil} onChange={(e) => set({ openUntil: e.target.value as any })} className={inputCls}>
            {OPEN_UNTIL.map((k) => <option key={k} value={k}>{OPEN_UNTIL_LABELS[k]}</option>)}
          </select>
        </Field>
      )}
      {openOn && w.openUntil === "weekday" && <div className={rows ? "" : "grid gap-4 sm:grid-cols-2"}>
        <Field label={SETTINGS_HELP.openPickupsUntilDay.label} help="openPickupsUntilDay" changed={w.openUntilDay !== d.openUntilDay}>
          <select value={w.openUntilDay} onChange={(e) => set({ openUntilDay: Number(e.target.value) })} className={inputCls}>
            {ALL_DAYS.map((day) => <option key={day} value={day}>{DAY_SHORT[day]}</option>)}
          </select>
        </Field>
        <Field label={SETTINGS_HELP.openPickupsUntilTime.label} help="openPickupsUntilTime" changed={w.openUntilTime !== d.openUntilTime}><input type="time" value={w.openUntilTime} onChange={(e) => set({ openUntilTime: e.target.value || DEFAULT_OPEN_UNTIL_TIME })} className={inputCls} /></Field>
      </div>}
      {(!claims || w.freeAgents === "instant" || openOn) && !omit.includes("addEffective") && (
        <Field label="Instant Adds Take Effect" help="instantAdds" changed={w.addEffective !== d.addEffective} hint={w.addEffective === "next_day" ? "The move runs five minutes after midnight Eastern, in the order managers clicked; the dropped player plays for you until then." : "The player is on your roster the moment you add him."}>
          <select value={w.addEffective} onChange={(e) => set({ addEffective: e.target.value as any })} className={inputCls}>
            {ADD_EFFECTIVE.map((k) => <option key={k} value={k}>{ADD_EFFECTIVE_LABELS[k]}</option>)}
          </select>
        </Field>
      )}
      {claims && (rows
        ? <SettingBlock label="Run Days" help="runDays" changed={!sameDays} hint={runLine}>{runDays}</SettingBlock>
        : <Field as="div" label="Run Days" help="runDays" changed={!sameDays} hint={runLine}>{runDays}</Field>)}
      {/* No empty row when every field in it is left out (a non-FAAB mode with both omitted). */}
      {(showRunTime || showPostDrop || showMinBid) && <div className={rows ? "" : `grid gap-4 ${tailCols}`}>
        {showRunTime && <Field label={SETTINGS_HELP.runTime.label} help="runTime" changed={w.runTime !== d.runTime}><input type="time" value={w.runTime} onChange={(e) => set({ runTime: e.target.value || DEFAULT_RUN_TIME })} className={inputCls} /></Field>}
        {/* The post-drop hold applies in every mode, first come included, so the field shows in every mode (unless the host step shows it). */}
        {showPostDrop && <Field label={SETTINGS_HELP.postDropDays.label} help="postDropDays" changed={w.postDropDays !== d.postDropDays} hint="Days a dropped player waits before any team can add him."><Num value={w.postDropDays} max={POST_DROP_DAYS_MAX} onChange={(n) => set({ postDropDays: n })} /></Field>}
        {showMinBid && <Field label={SETTINGS_HELP.waiverMinBid.label} help="waiverMinBid" changed={w.minBid !== d.minBid}><Num value={w.minBid} max={budget ?? FAAB_BUDGET_MAX} onChange={(n) => set({ minBid: n })} /></Field>}
      </div>}
      <Field label={SETTINGS_HELP.pendingClaimsVisibleTo.label} help="pendingClaimsVisibleTo" changed={w.pendingVisibleTo !== d.pendingVisibleTo} hint="Other managers see who a team claimed, never its bid.">
        <select value={w.pendingVisibleTo} onChange={(e) => set({ pendingVisibleTo: e.target.value as any })} className={inputCls}>{PENDING_CLAIM_VIEWERS.map((k) => <option key={k} value={k}>{PENDING_CLAIM_VIEWER_LABELS[k]}</option>)}</select>
      </Field>
      {usesFaab(w) && <Toggle label={SETTINGS_HELP.showHighBids.label} help="showHighBids" changed={w.showHighBids !== d.showHighBids} hint="Every manager sees the top pending bid on a player and who made it." checked={w.showHighBids} onChange={(v) => set({ showHighBids: v })} />}
      {usesFaab(w) && <Field label={SETTINGS_HELP.waiverWinnerPays.label} help="waiverWinnerPays" changed={w.winnerPays !== d.winnerPays} hint={winnerPaysText(w.winnerPays, capRoom)}>
        <select value={w.winnerPays} onChange={(e) => set({ winnerPays: e.target.value as any })} className={inputCls}>{WAIVER_WINNER_PAYS.map((k) => <option key={k} value={k}>{WAIVER_WINNER_PAYS_LABELS[k]}</option>)}</select>
      </Field>}
      {usesFaab(w) && <Field label={SETTINGS_HELP.bidTieBreak.label} help="bidTieBreak" changed={w.bidTieBreak !== d.bidTieBreak} hint={bidTieText(w.bidTieBreak, capRoom)}>
        <select value={w.bidTieBreak} onChange={(e) => set({ bidTieBreak: e.target.value as any })} className={inputCls}>{BID_TIE_BREAKS.map((k) => <option key={k} value={k}>{BID_TIE_BREAK_LABELS[k]}</option>)}</select>
      </Field>}
      {usesFaab(w) && <Field label={SETTINGS_HELP.claimGroupOrder.label} help="claimGroupOrder" changed={w.groupOrder !== d.groupOrder} hint={groupOrderText(w.groupOrder)}>
        <select value={w.groupOrder} onChange={(e) => set({ groupOrder: e.target.value as any })} className={inputCls}>{GROUP_ORDERS.map((k) => <option key={k} value={k}>{GROUP_ORDER_LABELS[k]}</option>)}</select>
      </Field>}
      <Field label={SETTINGS_HELP.blockInjuredClaims.label} help="blockInjuredClaims" changed={w.blockInjured !== d.blockInjured} hint="Refuses adds and claims on injured players. A commissioner's move for another team still goes through.">
        <select value={w.blockInjured} onChange={(e) => set({ blockInjured: e.target.value as any })} className={inputCls}>{INJURED_CLAIM_BLOCKS.map((k) => <option key={k} value={k}>{INJURED_CLAIM_BLOCK_LABELS[k]}</option>)}</select>
      </Field>
      <Field label={SETTINGS_HELP.blockMinorClaims.label} help="blockMinorClaims" changed={w.blockMinors !== d.blockMinors} hint="Refuses adds and claims on a player in the minors right now, or on anyone who fits this league's Minors spot. A commissioner's move for another team still goes through.">
        <select value={w.blockMinors} onChange={(e) => set({ blockMinors: e.target.value as WaiverSettings["blockMinors"] })} className={inputCls}>{MINORS_CLAIM_BLOCKS.map((k) => <option key={k} value={k}>{MINORS_CLAIM_BLOCK_LABELS[k]}</option>)}</select>
      </Field>
      <Toggle label={SETTINGS_HELP.forceDropWithClaim.label} help="forceDropWithClaim" changed={w.requireDrop !== d.requireDrop} hint="Every add or claim must name a drop, even with an open roster spot." checked={w.requireDrop} onChange={(v) => set({ requireDrop: v })} />
      <Toggle label={SETTINGS_HELP.forceClaimWithDrop.label} help="forceClaimWithDrop" changed={w.requireAdd !== d.requireAdd} hint={w.requireDrop ? "With Force a Drop with Each Claim on too, every move is a one-for-one swap, so roster sizes stay put." : "A drop must come with an add or a claim."} checked={w.requireAdd} onChange={(v) => set({ requireAdd: v })} />
      {/* Nothing to skip with no hold. */}
      {w.postDropDays > 0 && <Toggle label={SETTINGS_HELP.preventWaiverChurn.label} help="preventWaiverChurn" changed={w.preventChurn !== d.preventChurn} hint="A player added or claimed and then dropped in the same scoring period skips the post-drop hold." checked={w.preventChurn} onChange={(v) => set({ preventChurn: v })} />}
    </div>
  );
}
