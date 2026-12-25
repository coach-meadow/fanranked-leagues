import { siteName } from "../../../../../league-site/identity";
/**
 * Commissioner tools (spec §13): pinned note, email the league, invite by
 * email, a new invite link, weekly recap, roster edits, reset draft, close
 * season, delete league. The fun formats render every tool under
 * FunSettings on the Settings tab; the dynasty settings page asks for one
 * section at a time so each tool sits in the group it belongs to.
 */
import { errMsg } from "@/lib/errMsg";
import { trackInviteSent } from "@/lib/analytics";
import { useEffect, useState } from "react";
import { invalidateLeague } from "./leagueKeys";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { useInTool, useToolToast } from "./ToolLine";
import { apiRequest } from "@/lib/queryClient";
import { BigButton, SmallButton, etToday } from "./AppShell";
import { SettingsSection } from "./SettingsGroups";
import { Toggle } from "./Sheet";
import { TeamBadge } from "@/components/ui/team-badge";
import { EmailLeagueForm } from "./EmailLeagueForm";
import { LeagueProPanel, type LeagueProResponse } from "@/lib/siteProSeats";
import { distinctManagers } from "@shared/hosted/membersRows";
import { renewalDeleteWarning, type Renewal } from "./RenewClonePanel";
import { slotCode } from "@shared/hosted/rosterSlots";
import { RETRO_SEATS, rosterEditDated, rosterEditSeat, rosterEditShown } from "@shared/hosted/commishTools";
import type { SettingsHelpKey } from "@shared/hosted/settingsHelp";
import { WAIVERS_SET_LINE, reasonProblem } from "@shared/hosted/commishOverrides";
import { ET_ZONE, zonedLocalToIso } from "@shared/hosted/etTime";
import { useSiteEmails } from "./PushSettings";

const inputCls = "h-9 w-full rounded-md border border-border bg-background px-2.5 text-[13px] outline-none focus:border-primary";
const areaCls = "min-h-[84px] w-full rounded-md border border-border bg-background px-2.5 py-2 text-[13px] outline-none focus:border-primary";

type Meta = {
  league: { id: string; name: string; kind: string; state: string; inviteCode: string; renewal?: Renewal };
  membership?: { openJoin?: boolean; maxMembers?: number; nudge?: boolean } | null;
  franchises: { id: string; name: string; userId: string | null; open?: boolean }[];
  isCommissioner: boolean; isOwner?: boolean;
  /** The league finished a season on FanRanked (leagueLifecycle.hasPlayedASeason): its year and its record are fixed. */
  hasPlayedASeason?: boolean;
  note?: { body: string } | null;
  history?: any[];
};

/** Which tools to render. Messages: pinned note and league email. Invites: invite by email and the invite link. Rosters: roster edits and position limits. Season: recap, pool, reset draft, close season. Results: the commissioner's overrides. Waiver Dates and Move Counts: one player's waiver status and a team's used adds and claims. Danger: delete. */
export type CommishSection = "messages" | "invites" | "rosters" | "season" | "results" | "waiverDates" | "moveCounts" | "pro" | "danger";
const ALL_SECTIONS: CommishSection[] = ["messages", "invites", "rosters", "season", "results", "waiverDates", "moveCounts", "pro", "danger"];

/** One tool: the shared section heading (Title Case, one-line hint, an optional InfoTip) and a padded body. */
function Tool({ title, hint, help, compact, switched = false, children }: { title: string; hint?: string; help?: SettingsHelpKey; compact?: boolean; /** Shown by a switch above it under a Commissioner Tools row, which names it. */ switched?: boolean; children: React.ReactNode }) {
  // Under its Commissioner Tools row the row says what the tool is, so it starts at its fields (Round 2, as drawn).
  const inTool = useInTool();
  return (
    <div>
      {!(inTool && switched) && <SettingsSection title={title} hint={inTool ? undefined : hint} help={inTool ? undefined : help} compact={!!compact} />}
      <div className={`${compact ? "px-4" : "px-6"} pb-4 pt-2`}>{children}</div>
    </div>
  );
}

export function CommishTools({ meta, compact, embedded = false, sections = ALL_SECTIONS }: { meta: Meta; compact?: boolean; embedded?: boolean; sections?: CommishSection[] }) {
  const { league } = meta;
  const { toast } = useToolToast();
  const qc = useQueryClient();
  const [, nav] = useLocation();
  const refresh = () => invalidateLeague(qc, league.id);
  const call = async (method: "PUT" | "POST" | "DELETE", path: string, body: any, ok: string) => {
    try { const r = await apiRequest(method, `/api/hosted/leagues/${league.id}/fun${path}`, body); refresh(); toast({ title: ok }); return await r.json().catch(() => ({})); }
    catch (e: any) { toast({ title: "Not done", description: errMsg(e), variant: "destructive" }); return null; }
  };
  const Btn = compact ? BigButton : SmallButton;
  // Under the Pinned Note and League Email row, a switch shows one of the two at a time, as drawn.
  const inTool = useInTool();
  const [message, setMessage] = useState<"note" | "email">("note");
  const draftKind = league.kind === "long_ball" || league.kind === "playoff_draft";
  const dynasty = league.kind === "dynasty" || !league.kind;
  // The teams an emailed invite can be for: a draft league's teams with no manager.
  const openTeams = dynasty || draftKind ? meta.franchises.filter((f) => !f.userId) : [];
  // Open Join off (an import with rosters starts so): the invite link seats nobody, so each emailed invite names its team.
  const claimOnly = meta.membership?.openJoin === false;

  const [note, setNote] = useState(meta.note?.body ?? "");
  const [emails, setEmails] = useState("");
  const [inviteNote, setInviteNote] = useState("");
  // Invite by Email for one open team: the address gets that team's claim link, not the open invite link.
  const [inviteTeam, setInviteTeam] = useState("");
  const [confirm, setConfirm] = useState("");
  const [resetOpen, setResetOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  // Close the Season: the server answers season_not_over when the games are not done; a second click forces it.
  const [closeWarn, setCloseWarn] = useState<string | null>(null);
  const closeSeasonNow = async () => {
    try { await apiRequest("POST", `/api/hosted/leagues/${league.id}/fun/close-season`, {}); refresh(); toast({ title: "Season closed" }); setCloseOpen(false); }
    catch (e: any) {
      const msg = errMsg(e);
      if (/Close anyway/.test(msg)) setCloseWarn(msg);
      else toast({ title: "Not done", description: msg, variant: "destructive" });
    }
  };
  const [linkOpen, setLinkOpen] = useState(false);
  const sendsEmail = useSiteEmails();
  const mailName = sendsEmail ? "League Email" : "League Message";
  const [busy, setBusy] = useState(false);
  const has = (k: CommishSection) => sections.includes(k);

  return (
    <div className={compact ? "pb-4" : "pb-2"}>
      {!embedded && <div className={`${compact ? "px-4" : "px-6"} pb-2 pt-5`}><div className="font-display text-[22px] leading-none">Commissioner Tools</div><div className="mt-0.5 text-[12px] text-muted-foreground">Messages, invites, roster fixes and the season switches. Each tool acts as soon as you press its button.</div></div>}

      {has("messages") && <>
      {inTool && (
        <div className={`${compact ? "px-4" : "px-6"} pt-3`}>
          <div className="shf-seg tool-seg" role="group" aria-label={`Pinned Note or ${mailName}`}>
            <button type="button" className={message === "note" ? "on" : undefined} aria-pressed={message === "note"} onClick={() => setMessage("note")}>Pinned Note</button>
            <button type="button" className={message === "email" ? "on" : undefined} aria-pressed={message === "email"} onClick={() => setMessage("email")}>{mailName}</button>
          </div>
        </div>
      )}
      {(!inTool || message === "note") && <Tool title="Pinned Note" hint="Shows at the top of every tab for every member. Leave empty to remove it." compact={compact} switched>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={600} placeholder="Payouts, house rules, the group chat link…" className={areaCls} />
        <div className="mt-2 flex justify-end"><Btn onClick={() => call("PUT", "/note", { body: note }, note.trim() ? "Note pinned" : "Note removed")}>{note.trim() ? "Pin Note" : "Remove Note"}</Btn></div>
      </Tool>}

      {(!inTool || message === "email") && <Tool title={sendsEmail ? "Email the League" : "Message the League"} hint="Goes to every member's inbox and into league chat. Five per day." compact={compact} switched>
        <EmailLeagueForm leagueId={league.id} members={distinctManagers(meta.franchises)} compact={compact} emailOff={(meta as any).membership?.emailOff === true} />
      </Tool>}
      </>}

      {has("invites") && <>
      {sendsEmail && <Tool title="Invite by Email" hint={`One address per line or comma-separated. Each gets the join link from ${siteName()} with your name on it.`} compact={compact}>
        <textarea value={emails} onChange={(e) => setEmails(e.target.value)} placeholder={"friend@example.com\nanother@example.com"} className={areaCls} />
        <input value={inviteNote} onChange={(e) => setInviteNote(e.target.value)} maxLength={400} placeholder="Optional note (shown in the email)" className={`${inputCls} mt-2`} />
        {openTeams.length > 0 && <>
          <select value={inviteTeam} onChange={(e) => setInviteTeam(e.target.value)} className={`${inputCls} mt-2`} aria-label="Team for This Invite"><option value="">{claimOnly ? "Pick the team this invite is for" : "Any open team (the invite link)"}</option>{openTeams.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
          {inviteTeam && <div className="mt-1 text-[12px] text-muted-foreground">Each address gets this team's own link and lands on it. Send one address per team.</div>}
        </>}
        <div className="mt-2 flex justify-end"><Btn disabled={!emails.trim() || busy || (claimOnly && !inviteTeam)} onClick={async () => { setBusy(true); const r = await call("POST", "/invite/email", { emails, note: inviteNote, ...(inviteTeam ? { franchiseId: inviteTeam } : {}) }, "Invites sent"); setBusy(false); if (r) { trackInviteSent("email", Number(r.sent ?? 0)); setEmails(""); setInviteTeam(""); toast({ title: `${r.sent} of ${r.attempted} delivered` }); } }}>Send Invites</Btn></div>
        {/* Every draft kind is nudged (inviteNudge.ts, WP10 10.7), so each gets the switch. */}
        {(dynasty || draftKind) && <div className="mt-3"><Toggle label="Nudge Before the Draft" hint="Three days before a scheduled draft, anyone emailed who has not taken a seat gets the invite again, while a team is still open to join. Anyone who left or was removed is skipped." checked={meta.membership?.nudge !== false} onChange={async (v) => { try { await apiRequest("PATCH", `/api/hosted/leagues/${league.id}/settings`, { membership: { ...(meta.membership ?? {}), nudge: v } }); refresh(); } catch (e: any) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); } }} /></div>}
      </Tool>}

      {/* COMM-1: only the league owner makes a new link (onboarding.regenerateInviteCode); a co-commissioner never sees it. */}
      {meta.isOwner !== false && <Tool title="New Invite Link" hint="The old link stops working the moment you make a new one, and so do open teams' claim links and the Discord server invite. Members already in stay in." compact={compact}>
        {!linkOpen ? <Btn variant="outline" onClick={() => setLinkOpen(true)}>Make a New Link…</Btn> : (
          <div className="flex flex-wrap items-center gap-2"><span className="text-[13px]">Anyone holding the old link is locked out. Sure?</span><Btn onClick={async () => { try { await apiRequest("POST", `/api/hosted/leagues/${league.id}/invite/regenerate`, {}); refresh(); toast({ title: "New invite link made" }); } catch (e: any) { toast({ title: "Not done", description: errMsg(e), variant: "destructive" }); } setLinkOpen(false); }}>Yes, Make a New One</Btn><Btn variant="outline" onClick={() => setLinkOpen(false)}>Keep It</Btn></div>
        )}
      </Tool>}
      </>}

      {has("rosters") && rosterEditShown(league.kind, league.state) && <RosterEditor meta={meta} compact={compact} onDone={refresh} />}

      {/* WP10 10.5: the commissioner sets a pick or saves an entry for a member who cannot; every save is audited with both names. */}
      {has("rosters") && (league.kind === "one_and_done" || league.kind === "october_box") && (league.state === "predraft" || league.state === "in_season") && <ActForTeamTool meta={meta} compact={compact} onDone={refresh} />}

      {has("rosters") && league.kind === "playoff_draft" && league.state !== "in_season" && (
        <Tool title="Position Limits" hint="Set on the settings form above (Max pitchers / Max hitters). Enforced in the draft room." compact={compact}>{null}</Tool>
      )}

      {has("season") && dynasty && league.state === "in_season" && <RecapTool leagueId={league.id} compact={compact} />}
      {has("season") && league.kind === "one_and_done" && (meta as any).isAdmin && <PoolTool seasonYear={Number((league as any).seasonYear) || new Date().getFullYear()} compact={compact} />}

      {has("season") && draftKind && (league.state === "predraft" || league.state === "drafting" || league.state === "in_season") && (
        <Tool title="Reset the Draft" hint={league.state === "in_season" ? "Allowed until the first game scores. Clears every roster and the draft board." : "Clears the scheduled draft and any picks made so far."} compact={compact}>
          {!resetOpen ? <Btn variant="outline" onClick={() => setResetOpen(true)}>Reset Draft…</Btn> : (
            <div className="flex flex-wrap items-center gap-2"><span className="text-[13px]">Everyone re-drafts. Sure?</span><Btn onClick={async () => { const r = await call("POST", "/draft/reset", {}, "Draft reset"); if (r) setResetOpen(false); }}>Yes, Reset</Btn><Btn variant="outline" onClick={() => setResetOpen(false)}>Cancel</Btn></div>
          )}
        </Tool>
      )}

      {has("season") && league.state === "in_season" && !dynasty && (
        <Tool title="Close the Season" hint="The league closes itself the day after the last game. Close it by hand only if that has not happened: the standings freeze and the champion is named." compact={compact}>
          {!closeOpen ? <Btn variant="outline" onClick={() => { setCloseWarn(null); setCloseOpen(true); }}>Close Season…</Btn> : closeWarn ? (
            <div className="flex flex-wrap items-center gap-2"><span className="text-[13px]">{closeWarn}</span><Btn onClick={async () => { const r = await call("POST", "/close-season", { force: true }, "Season closed"); if (r) { setCloseOpen(false); setCloseWarn(null); } }}>Close Anyway</Btn><Btn variant="outline" onClick={() => { setCloseOpen(false); setCloseWarn(null); }}>Cancel</Btn></div>
          ) : (
            <div className="flex flex-wrap items-center gap-2"><span className="text-[13px]">Standings freeze as they are right now.</span><Btn onClick={closeSeasonNow}>Close It</Btn><Btn variant="outline" onClick={() => setCloseOpen(false)}>Cancel</Btn></div>
          )}
        </Tool>
      )}

      {has("results") && dynasty && <AdjustmentsTool meta={meta} compact={compact} />}
      {has("results") && dynasty && <ChampionTool meta={meta} compact={compact} />}
      {has("results") && dynasty && <PlayerOverrideTool meta={meta} compact={compact} />}
      {has("waiverDates") && dynasty && <WaiverDatesTool meta={meta} compact={compact} />}
      {has("moveCounts") && dynasty && <MoveCountsTool meta={meta} compact={compact} />}
      {has("pro") && <LeagueProTool leagueId={league.id} compact={compact} />}

      {has("danger") && meta.isOwner !== false && (
        <Tool title="Delete This League" hint={league.state === "in_season" ? "Only possible while no team holds a player and no pick has scored." : "Removes the league, its members and its draft. There is no undo."} compact={compact}>
          {/* A linked league (renewed to or from) is named before the confirm (WP10 10.10). */}
          {renewalDeleteWarning(league.renewal) && <div className="mb-2 text-[13px]" data-testid="text-delete-linked-league">{renewalDeleteWarning(league.renewal)}</div>}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={`Type "${league.name}" to confirm`} className={inputCls} />
            <Btn variant="outline" disabled={confirm.trim() !== league.name} onClick={async () => { const r = await call("DELETE", "", { confirm }, "League deleted"); if (r) nav("/leagues"); }}>Delete</Btn>
          </div>
        </Tool>
      )}
    </div>
  );
}

/** Seats a retroactive move can name; the server refuses one the league does not have. */

function RosterEditor({ meta, compact, onDone }: { meta: Meta; compact?: boolean; onDone: () => void }) {
  const { league } = meta;
  const { toast } = useToolToast();
  const [fid, setFid] = useState(meta.franchises[0]?.id ?? "");
  const [q, setQ] = useState("");
  const [drop, setDrop] = useState("");
  const st = useQuery<any>({ queryKey: [`/api/hosted/leagues/${league.id}/fun/standings`] });
  const search = useQuery<{ players: { id: string; name: string; team: string; positions: string[]; taken: boolean }[] }>({ queryKey: [`/api/hosted/leagues/${league.id}/fun/roster-edit/search?q=${encodeURIComponent(q)}`], enabled: q.trim().length >= 2 });
  // Dynasty rosters come from the roster route (hardening plan 3.1); the fun formats keep reading standings.
  const dynasty = league.kind === "dynasty" || !league.kind;
  const ros = useQuery<any>({ queryKey: [`/api/hosted/leagues/${league.id}/roster?franchiseId=${fid}`], enabled: dynasty && !!fid });
  const row = (st.data?.standings ?? []).find((s: any) => s.franchiseId === fid);
  const rosterIds: string[] = dynasty ? (ros.data?.roster ?? []).map((r: any) => r.playerId) : row?.players ? row.players.map((p: any) => p.playerId) : (row?.playerIds ?? []);
  const rawNames: Record<string, any> = dynasty ? Object.fromEntries((ros.data?.roster ?? []).map((r: any) => [r.playerId, r.name])) : (st.data?.players ?? {});
  const nameOf = (id: string) => { const v = rawNames[id]; return typeof v === "string" ? v : v?.name ?? id; };
  const Btn = compact ? BigButton : SmallButton;
  // Retroactive moves: a past effective date rewrites the days from then on and re-scores finished weeks.
  const [eff, setEff] = useState("");
  const [moveTo, setMoveTo] = useState("");
  const [seat, setSeat] = useState("");
  const todayEt = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const retro = !!eff;
  const moveOffered = rosterEditDated(league.kind, league.state);
  const move = async (add: string | null, dropId: string | null, opts: { to?: string; seatOnly?: boolean } = {}) => {
    try {
      if (retro) {
        await apiRequest("POST", `/api/hosted/leagues/${league.id}/fun/roster-edit-retro`, { franchiseId: fid, add: opts.seatOnly ? dropId : add, drop: opts.seatOnly ? null : dropId, toFranchiseId: opts.to || null, slot: seat || null, effectiveDate: eff });
      } else {
        await apiRequest("POST", `/api/hosted/leagues/${league.id}/fun/roster-edit`, { franchiseId: fid, add, drop: dropId });
      }
      toast({ title: opts.seatOnly ? "Seat changed" : opts.to ? "Moved" : add && dropId ? "Swapped" : add ? "Added" : "Dropped", description: retro ? "Finished weeks from that date were re-scored." : undefined });
      setDrop(""); setQ(""); setMoveTo(""); onDone();
    }
    catch (e: any) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
  };
  return (
    <Tool title="Edit a Roster" hint={league.state === "in_season" ? "Injury replacement or a fix after a bad pick. Every change is logged and posted to league chat." : league.state === "offseason" ? "Fix a roster between seasons: pick a team, drop or add a player. Every change is logged and posted to league chat." : "Enter rosters by hand before the season opens: pick a team, search a player, add. Every change is logged and posted to league chat."} compact={compact}>
      {/* Team and Effective Date side by side, as drawn (Round 2). Long Ball scores current rosters for the whole season
       *, so a date would change nothing.
       */}
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <div className="mb-1 text-[11px] font-bold text-muted-foreground">Team</div>
          <select value={fid} onChange={(e) => { setFid(e.target.value); setDrop(""); setMoveTo(""); }} className={inputCls} aria-label="Team">{meta.franchises.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
        </div>
        {rosterEditDated(league.kind, league.state) && (
          <div>
            <div className="mb-1 text-[11px] font-bold text-muted-foreground">Effective Date (Optional)</div>
            <input type="date" value={eff} max={todayEt} onChange={(e) => setEff(e.target.value)} className={inputCls} aria-label="Effective date" />
          </div>
        )}
        {rosterEditDated(league.kind, league.state) && retro && rosterEditSeat(league.kind, league.state) && (
          <div>
            <div className="mb-1 text-[11px] font-bold text-muted-foreground">Seat</div>
            <select value={seat} onChange={(e) => setSeat(e.target.value)} className={inputCls}>
              <option value="">Bench (or the dropped player's seat)</option>
              {RETRO_SEATS.map((k) => <option key={k} value={k}>{slotCode(k)}</option>)}
            </select>
          </div>
        )}
      </div>
      {retro && (
        <div className="mt-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-[12px]">
          This move counts from {eff}. Every finished week from that date will be re-scored, so results and standings can change. Leave the date empty for a normal move.
          {eff && <button type="button" className="ml-1 font-semibold underline" onClick={() => setEff("")}>Clear Date</button>}
        </div>
      )}
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <div>
          <div className="mb-1 text-[11px] font-bold text-muted-foreground">Drop (Optional)</div>
          <select value={drop} onChange={(e) => setDrop(e.target.value)} className={inputCls}><option value="">Nobody</option>{rosterIds.map((id) => <option key={id} value={id}>{nameOf(id)}</option>)}</select>
        </div>
        <div>
          <div className="mb-1 text-[11px] font-bold text-muted-foreground">Add</div>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a player" className={inputCls} />
        </div>
      </div>
      {q.trim().length >= 2 && (
        <div className="mt-2 divide-y divide-border rounded-md border border-border">
          {(search.data?.players ?? []).map((p) => (
            <div key={p.id} className="flex items-center gap-2 px-2.5 py-1.5 text-[13px]">
              <span className="min-w-0 flex-1 truncate">{p.name} <span className="text-muted-foreground">{p.positions.join("/")}</span></span>
              <TeamBadge team={p.team} />
              {p.taken ? <span className="text-[11px] text-muted-foreground">rostered</span> : <SmallButton onClick={() => move(p.id, drop || null)}>{drop ? "Swap In" : "Add"}</SmallButton>}
            </div>
          ))}
          {(search.data?.players ?? []).length === 0 && <div className="px-2.5 py-2 text-xs text-muted-foreground">No matches.</div>}
        </div>
      )}
      {/* Moving a player to another team is a dated move (rosterEditSeat): offered as soon as a player is picked to drop,
          and picking a team with no date sets today's, so the warning above shows what it does (live test, Dec 12 2026). */}
      {moveOffered && !drop && !q.trim() && <div className="mt-1.5 text-[12px] text-muted-foreground">To move a player to another team, pick him under Drop.</div>}
      {drop && !q.trim() && moveOffered && (
        <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
          <select value={moveTo} onChange={(e) => { setMoveTo(e.target.value); if (e.target.value && !eff) setEff(todayEt); }} className={inputCls} aria-label="Move to team">
            <option value="">Move to Another Team (Optional)</option>
            {meta.franchises.filter((f) => f.id !== fid).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          {moveTo && <Btn onClick={() => move(null, drop, { to: moveTo })}>Move</Btn>}
          {!moveTo && seat && <Btn variant="outline" onClick={() => move(null, drop, { seatOnly: true })}>Change Seat</Btn>}
        </div>
      )}
      {drop && !q.trim() && !moveTo && <div className="mt-2 flex justify-end"><Btn variant="outline" onClick={() => move(null, drop)}>Drop Only</Btn></div>}
    </Tool>
  );
}

/**
 * Act for Team (WP10 10.5): the commissioner picks a team, then sets a One and Done pick (or clears one) or saves a
 * Box Pool entry on its behalf. Every call carries `franchiseId`; Reads use the same routes with `?franchiseId=`.
 */
function ActForTeamTool({ meta, compact, onDone }: { meta: Meta; compact?: boolean; onDone: () => void }) {
  const { league } = meta;
  const [fid, setFid] = useState(meta.franchises.find((f) => f.userId)?.id ?? meta.franchises[0]?.id ?? "");
  const team = meta.franchises.find((f) => f.id === fid) ?? null;
  return (
    <Tool title="Act for Team" hint="Set a pick or save an entry for a member who cannot get to it. Every save is logged with your name and the team's." compact={compact}>
      <div className="mb-1 text-[11px] font-bold text-muted-foreground">Team</div>
      <select value={fid} onChange={(e) => setFid(e.target.value)} className={inputCls} aria-label="Team">{meta.franchises.map((f) => <option key={f.id} value={f.id}>{f.name}{f.open ? " (open team)" : ""}</option>)}</select>
      {team && league.kind === "one_and_done" && <ActForPick leagueId={league.id} team={team} compact={compact} onDone={onDone} />}
      {team && league.kind === "october_box" && <ActForEntry leagueId={league.id} team={team} compact={compact} onDone={onDone} />}
    </Tool>
  );
}

function ActForPick({ leagueId, team, compact, onDone }: { leagueId: string; team: { id: string; name: string }; compact?: boolean; onDone: () => void }) {
  const { toast } = useToolToast();
  const qc = useQueryClient();
  const [date, setDate] = useState(etToday());
  const [slot, setSlot] = useState<"H" | "P">("H");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const dayKey = `/api/hosted/leagues/${leagueId}/fun/day/${date}?franchiseId=${team.id}`;
  const day = useQuery<any>({ queryKey: [dayKey], enabled: /^\d{4}-\d{2}-\d{2}$/.test(date) });
  const board = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/board?date=${date}&slot=${slot}&q=${encodeURIComponent(q.trim())}&franchiseId=${team.id}&limit=12`], enabled: q.trim().length >= 2 });
  const Btn = compact ? BigButton : SmallButton;
  const done = (title: string) => { toast({ title, description: `${team.name}, ${date}` }); qc.invalidateQueries({ queryKey: [dayKey] }); setQ(""); onDone(); };
  const setPick = async (playerId: string) => {
    setBusy(true);
    try { await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/day/${date}/pick`, { slot, playerId, franchiseId: team.id }); done("Pick saved for the team"); }
    catch (e: any) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const clearPick = async (s: string) => {
    setBusy(true);
    try { await apiRequest("DELETE", `/api/hosted/leagues/${leagueId}/fun/day/${date}/pick/${s}?franchiseId=${team.id}`); done("Pick cleared for the team"); }
    catch (e: any) { toast({ title: "Not cleared", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const picks: any[] = day.data?.picks ?? [];
  return (
    <div className="mt-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <div><div className="mb-1 text-[11px] font-bold text-muted-foreground">Date</div><input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} aria-label="Date" /></div>
        <div><div className="mb-1 text-[11px] font-bold text-muted-foreground">Slot</div><select value={slot} onChange={(e) => setSlot(e.target.value as "H" | "P")} className={inputCls} aria-label="Slot"><option value="H">Hitter</option><option value="P">Pitcher</option></select></div>
      </div>
      <div className="mt-2 text-[12px] text-muted-foreground">
        {picks.length === 0 ? `${team.name} has no picks for ${date}.` : picks.map((p) => (
          <span key={p.id} className="mr-3 inline-flex items-center gap-1.5">
            <span>{p.slot === "P" ? "Pitcher" : "Hitter"}: <b className="text-foreground">{p.player?.name ?? p.playerId}</b>{p.alt ? ` (alt ${p.alt.name})` : ""} · {p.status}</span>
            {p.status === "pending" && <button type="button" disabled={busy} onClick={() => clearPick(p.slot)} className="font-bold text-primary disabled:opacity-50">Clear</button>}
          </span>
        ))}
      </div>
      <div className="mt-2"><div className="mb-1 text-[11px] font-bold text-muted-foreground">Search</div><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search a ${slot === "P" ? "pitcher" : "hitter"} playing ${date}`} className={inputCls} aria-label="Search" /></div>
      {q.trim().length >= 2 && (
        <div className="mt-2 divide-y divide-border rounded-md border border-border">
          {(board.data?.players ?? []).map((p: any) => (
            <div key={p.id} className="flex items-center gap-2 px-2.5 py-1.5 text-[13px]">
              <span className="min-w-0 flex-1">{p.name} <span className="text-muted-foreground">{(p.positions ?? []).join("/")}{p.opp ? ` · ${p.home ? "vs" : "at"} ${p.opp}` : ""}</span></span>
              <TeamBadge team={p.team} />
              {p.usable === false ? <span className="text-[11px] text-muted-foreground">used</span> : <Btn disabled={busy} onClick={() => setPick(p.id)}>Set</Btn>}
            </div>
          ))}
          {board.data && (board.data.players ?? []).length === 0 && <div className="px-2.5 py-2 text-xs text-muted-foreground">No matches on that day.</div>}
        </div>
      )}
    </div>
  );
}

function ActForEntry({ leagueId, team, compact, onDone }: { leagueId: string; team: { id: string; name: string }; compact?: boolean; onDone: () => void }) {
  const { toast } = useToolToast();
  const qc = useQueryClient();
  const key = `/api/hosted/leagues/${leagueId}/fun/entry?franchiseId=${team.id}`;
  const entry = useQuery<any>({ queryKey: [key] });
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The saved entry seeds the selects once per team; edits stay local until Save.
  useEffect(() => {
    if (!entry.data || loadedFor === team.id) return;
    setLoadedFor(team.id);
    setPicks(Object.fromEntries((entry.data.picks ?? []).map((p: any) => [p.boxId, p.playerId])));
  }, [entry.data, loadedFor, team.id]);
  const boxes: any[] = entry.data?.boxes ?? [];
  const Btn = compact ? BigButton : SmallButton;
  const save = async () => {
    setBusy(true);
    try {
      const r = await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/entry`, { franchiseId: team.id, picks: Object.entries(picks).filter(([, v]) => v).map(([boxId, playerId]) => ({ boxId, playerId })) });
      const j = await r.json().catch(() => ({}));
      toast({ title: j.complete ? "Entry saved for the team" : "Partial entry saved for the team", description: team.name });
      qc.invalidateQueries({ queryKey: [key] }); onDone();
    } catch (e: any) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  if (!entry.data) return <div className="mt-2 text-[12px] text-muted-foreground">Loading the entry.</div>;
  if (boxes.length === 0) return <div className="mt-2 text-[12px] text-muted-foreground">The boxes are not built yet.</div>;
  return (
    <div className="mt-2">
      {entry.data.lockAt && new Date(entry.data.lockAt).getTime() <= Date.now() && <div className="mb-2 text-[12px] text-muted-foreground">Entries are locked; the server will refuse a save.</div>}
      <div className="grid gap-2 sm:grid-cols-2">
        {boxes.map((b) => (
          <div key={b.id}>
            <div className="mb-1 text-[11px] font-bold text-muted-foreground">{b.label}</div>
            <select value={picks[b.id] ?? ""} onChange={(e) => setPicks({ ...picks, [b.id]: e.target.value })} className={inputCls} aria-label={b.label}>
              <option value="">Empty</option>
              {(b.players ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}{p.team ? ` (${p.team})` : ""}</option>)}
            </select>
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="text-[12px] text-muted-foreground">{Object.values(picks).filter(Boolean).length} of {boxes.length} boxes filled.</span>
        <Btn disabled={busy} onClick={save}>Save Entry for {team.name}</Btn>
      </div>
    </div>
  );
}

const fieldHead = "mb-1 text-[11px] font-bold text-muted-foreground";

/**
 * The Reason box every override tool takes. The server refuses a save without one (commishOverrides.reasonProblem), so
 * the box says it is required and, while Save waits on it, says so under the box (live test, Dec 12 2026: Save sat
 * greyed out with no sign why).
 */
function ReasonField({ value, onChange, className }: { value: string; onChange: (v: string) => void; className?: string }) {
  const problem = reasonProblem(value);
  return (
    <div className={className}>
      <div className={fieldHead}>Reason (Required)</div>
      <input value={value} onChange={(e) => onChange(e.target.value)} maxLength={200} placeholder="Every manager sees this" className={inputCls} aria-label="Reason" aria-required="true" />
      {problem && <div className="mt-1 text-[11.5px] text-muted-foreground">{problem}</div>}
    </div>
  );
}

/** The overrides read and each tool's save: every tool here acts at once, reads the same list and reports the same way. */
function useOverrides(leagueId: string) {
  const { toast } = useToolToast();
  const qc = useQueryClient();
  const q = useQuery<any>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/commish-overrides`] });
  const [busy, setBusy] = useState(false);
  const send = async (method: "POST" | "DELETE", path: string, body: unknown, ok: string) => {
    setBusy(true);
    try {
      await apiRequest(method, `/api/hosted/leagues/${leagueId}/fun/commish/${path}`, body);
      await invalidateLeague(qc, leagueId);
      toast({ title: ok });
      return true;
    } catch (e: any) { toast({ title: "Not done", description: errMsg(e), variant: "destructive" }); return false; }
    finally { setBusy(false); }
  };
  return { data: q.data, busy, send };
}

/** One override on a tool's list with its Undo, which asks once more first. `asking` is the row being asked about, so
 *  only one asks at a time. */
function UndoRow({ id, line, sub, word, busy, asking, setAsking, onYes }: { id: string; line: React.ReactNode; sub: React.ReactNode; word: "Undo" | "Clear"; busy: boolean; asking: string | null; setAsking: (id: string | null) => void; onYes: () => Promise<void> }) {
  return (
    <div className="flex flex-wrap items-center gap-2 px-2.5 py-1.5 text-[13px]">
      <span className="min-w-0 flex-1">{line}<span className="block text-[11px] text-muted-foreground">{sub}</span></span>
      {asking === id
        ? <><SmallButton disabled={busy} onClick={async () => { await onYes(); setAsking(null); }}>{`Yes, ${word}`}</SmallButton><SmallButton variant="outline" onClick={() => setAsking(null)}>Keep It</SmallButton></>
        : <SmallButton variant="outline" onClick={() => setAsking(id)}>{word}</SmallButton>}
    </div>
  );
}

type FoundPlayer = { id: string; name: string; team: string; positions: string[]; taken?: boolean };

/** Search a player for a tool to act on. `freeOnly`: one on a team shows, says so and cannot be chosen. */
function PlayerSearch({ leagueId, q, setQ, placeholder, freeOnly = false, onPick }: { leagueId: string; q: string; setQ: (q: string) => void; placeholder: string; freeOnly?: boolean; onPick: (p: FoundPlayer) => void }) {
  const asked = q.trim().length >= 2;
  const search = useQuery<{ players: FoundPlayer[] }>({ queryKey: [`/api/hosted/leagues/${leagueId}/fun/roster-edit/search?q=${encodeURIComponent(q)}`], enabled: asked });
  const players = search.data?.players ?? [];
  return (
    <>
      <div className={fieldHead}>Player</div>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} className={inputCls} aria-label="Player" />
      {asked && (
        <div className="mt-2 divide-y divide-border rounded-md border border-border">
          {players.map((p) => (
            <div key={p.id} className="flex items-center gap-2 px-2.5 py-1.5 text-[13px]">
              <span className="min-w-0 flex-1">{p.name} <span className="text-muted-foreground">{p.positions.join("/")}{freeOnly && p.taken ? ", on a team" : ""}</span></span>
              <TeamBadge team={p.team} />
              <SmallButton disabled={freeOnly && p.taken} onClick={() => onPick(p)}>Choose</SmallButton>
            </div>
          ))}
          {players.length === 0 && <div className="px-2.5 py-2 text-xs text-muted-foreground">No matches.</div>}
        </div>
      )}
    </>
  );
}

/**
 * Standings and Score Adjustments: a team's wins or points, or one final score, with a required reason. The server
 * says which numbers this league's format counts and which matchups can move; every use is logged and posted to chat.
 */
function AdjustmentsTool({ meta, compact }: { meta: Meta; compact?: boolean }) {
  const { league } = meta;
  const o = useOverrides(league.id);
  const adjust = o.data?.adjust;
  const Btn = compact ? BigButton : SmallButton;
  const [what, setWhat] = useState<"team" | "matchup">("team");
  const [fid, setFid] = useState(meta.franchises[0]?.id ?? "");
  const [field, setField] = useState("");
  const [category, setCategory] = useState("");
  const [amount, setAmount] = useState("");
  const [matchupId, setMatchupId] = useState("");
  const [sideA, setSideA] = useState("");
  const [sideB, setSideB] = useState("");
  const [reason, setReason] = useState("");
  const [undoing, setUndoing] = useState<string | null>(null);
  const fields: any[] = adjust?.fields ?? [];
  const chosen = fields.find((f) => f.key === field) ?? fields[0] ?? null;
  const games: any[] = adjust?.matchups ?? [];
  const game = games.find((m) => m.id === matchupId) ?? null;
  const reset = () => { setAmount(""); setSideA(""); setSideB(""); setReason(""); setMatchupId(""); setCategory(""); };
  const save = async () => {
    const body = what === "matchup" ? { kind: "matchup", matchupId, a: Number(sideA) || 0, b: Number(sideB) || 0, reason } : { kind: "team", franchiseId: fid, field: chosen?.key, amount: Number(amount), category: category || null, reason };
    if (await o.send("POST", "adjustments", body, "Adjustment saved and posted to league chat")) reset();
  };
  return (
    <Tool title="Standings and Score Adjustments" help="standingsAdjustments" hint="Every manager sees the change, the reason and a note on the number. It stays through re-scoring and rollover." compact={compact}>
      {adjust?.refused ? <div className="text-[13px] text-muted-foreground">{adjust.refused}</div> : adjust && (
        <>
          {games.length > 0 && (
            <div className="mb-2">
              <div className={fieldHead}>Adjust</div>
              <select value={what} onChange={(e) => setWhat(e.target.value as "team" | "matchup")} className={inputCls} aria-label="Adjust"><option value="team">A team's season</option><option value="matchup">One matchup score</option></select>
            </div>
          )}
          {what === "team" ? (
            <div className="grid gap-2 sm:grid-cols-2">
              <div><div className={fieldHead}>Team</div><select value={fid} onChange={(e) => setFid(e.target.value)} className={inputCls} aria-label="Team">{meta.franchises.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></div>
              <div><div className={fieldHead}>Number</div><select value={chosen?.key ?? ""} onChange={(e) => setField(e.target.value)} className={inputCls} aria-label="Number">{fields.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</select></div>
              {adjust.categories.length > 0 && <div><div className={fieldHead}>Category (Optional)</div><select value={category} onChange={(e) => setCategory(e.target.value)} className={inputCls} aria-label="Category"><option value="">The total only</option>{adjust.categories.map((c: string) => <option key={c} value={c}>{c}</option>)}</select></div>}
              <div><div className={fieldHead}>Amount</div><input type="number" step={chosen?.whole ? 1 : "any"} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Use a minus sign to take away" className={inputCls} aria-label="Amount" /></div>
            </div>
          ) : (
            <>
              <div className={fieldHead}>Matchup</div>
              <select value={matchupId} onChange={(e) => setMatchupId(e.target.value)} className={inputCls} aria-label="Matchup"><option value="">Pick a final matchup</option>{games.map((m) => <option key={m.id} value={m.id}>Week {m.week}: {m.a} {m.scoreA ?? ""}, {m.b} {m.scoreB ?? ""}</option>)}</select>
              {game && (
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <div><div className={fieldHead}>{game.a}</div><input type="number" step={adjust.whole ? 1 : "any"} value={sideA} onChange={(e) => setSideA(e.target.value)} placeholder="Add or take away" className={inputCls} aria-label={game.a} /></div>
                  <div><div className={fieldHead}>{game.b}</div><input type="number" step={adjust.whole ? 1 : "any"} value={sideB} onChange={(e) => setSideB(e.target.value)} placeholder="Add or take away" className={inputCls} aria-label={game.b} /></div>
                </div>
              )}
            </>
          )}
          <ReasonField className="mt-2" value={reason} onChange={setReason} />
          <div className="mt-2 flex justify-end"><Btn disabled={o.busy || reasonProblem(reason) != null || (what === "matchup" ? !game : !amount)} onClick={save}>Save Adjustment</Btn></div>
        </>
      )}
      {(o.data?.adjustments ?? []).length > 0 && (
        <div className="mt-3 divide-y divide-border rounded-md border border-border">
          {o.data.adjustments.map((a: any) => (
            <UndoRow key={a.id} id={a.id} line={<>{a.season}: {a.change}</>} sub={a.reason} word="Undo" busy={o.busy} asking={undoing} setAsking={setUndoing} onYes={async () => { await o.send("DELETE", `adjustments/${a.id}`, undefined, "Adjustment undone"); }} />
          ))}
        </div>
      )}
    </Tool>
  );
}

/**
 * Override the League Champion: pick a finished season, set its top three, say why. The season's teams and its current
 * podium come from the server; the games stay as played and every page shows the result as a commissioner decision.
 */
function ChampionTool({ meta, compact }: { meta: Meta; compact?: boolean }) {
  const { league } = meta;
  const o = useOverrides(league.id);
  const seasons: number[] = o.data?.podium?.seasons ?? [];
  const Btn = compact ? BigButton : SmallButton;
  const [picked, setPicked] = useState<number | null>(null);
  const season = picked ?? seasons[0] ?? null;
  const q = useQuery<any>({ queryKey: [`/api/hosted/leagues/${league.id}/fun/commish/podium/${season}`], enabled: season != null && !o.data?.podium?.refused });
  const [places, setPlaces] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [undoing, setUndoing] = useState(false);
  const teams: any[] = q.data?.teams ?? [];
  const decision = q.data?.decision ?? null;
  const placeOf = (k: "first" | "second" | "third") => places[k] ?? q.data?.podium?.[k] ?? "";
  const rows = (["first", "second", "third"] as const).slice(0, q.data?.places ?? 0);
  const label = { first: "Champion", second: "Second Place", third: "Third Place" };
  const save = async () => {
    if (await o.send("POST", "podium", { season, first: placeOf("first"), second: placeOf("second") || null, third: placeOf("third") || null, reason }, "Decision saved and posted to league chat")) { setPlaces({}); setReason(""); }
  };
  return (
    <Tool title="Override the League Champion" help="overrideChampion" hint="For a finished season, after a dispute or a bad import. The games stay as played, and every page shows the result as your decision." compact={compact}>
      {o.data?.podium?.refused ? <div className="text-[13px] text-muted-foreground">{o.data.podium.refused}</div> : !seasons.length ? <div className="text-[13px] text-muted-foreground">No finished seasons yet. A season can be changed here once it closes.</div> : (
        <>
          <div className={fieldHead}>Season</div>
          <select value={season ?? ""} onChange={(e) => { setPicked(Number(e.target.value)); setPlaces({}); setUndoing(false); }} className={inputCls} aria-label="Season">{seasons.map((s) => <option key={s} value={s}>{s}</option>)}</select>
          {q.error && <div className="mt-2 text-[13px] text-muted-foreground">{errMsg(q.error)}</div>}
          {teams.length > 0 && (
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              {rows.map((k) => <div key={k}><div className={fieldHead}>{label[k]}</div><select value={placeOf(k)} onChange={(e) => setPlaces({ ...places, [k]: e.target.value })} className={inputCls} aria-label={label[k]}><option value="">Pick a team</option>{teams.map((t) => <option key={t.teamKey} value={t.teamKey}>{t.name}</option>)}</select></div>)}
            </div>
          )}
          <ReasonField className="mt-2" value={reason} onChange={setReason} />
          <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
            {decision && (undoing
              ? <><span className="text-[13px]">Back to how the season finished?</span><SmallButton disabled={o.busy} onClick={async () => { if (await o.send("DELETE", `podium/${season}`, undefined, "Decision undone")) { setPlaces({}); setUndoing(false); } }}>Yes, Undo</SmallButton><SmallButton variant="outline" onClick={() => setUndoing(false)}>Keep It</SmallButton></>
              : <SmallButton variant="outline" onClick={() => setUndoing(true)}>Undo Decision</SmallButton>)}
            <Btn disabled={o.busy || reasonProblem(reason) != null || !placeOf("first")} onClick={save}>Save Decision</Btn>
          </div>
          {decision && <div className="mt-2 text-[12px] text-muted-foreground">The {season} finish is a commissioner decision: {decision.reason}</div>}
        </>
      )}
    </Tool>
  );
}

/**
 * Player Status and Position Overrides: search a player, set the positions he plays here, his pool status or both, and
 * say why. The list keeps each override beside what he earned, and clearing one puts him back on the rules.
 */
function PlayerOverrideTool({ meta, compact }: { meta: Meta; compact?: boolean }) {
  const { league } = meta;
  const o = useOverrides(league.id);
  const Btn = compact ? BigButton : SmallButton;
  const [q, setQ] = useState("");
  const [player, setPlayer] = useState<{ id: string; name: string; positions: string[] } | null>(null);
  const [changePositions, setChangePositions] = useState(false);
  const [positions, setPositions] = useState<string[]>([]);
  const [pool, setPool] = useState("");
  const [reason, setReason] = useState("");
  const [clearing, setClearing] = useState<string | null>(null);
  const list: any[] = o.data?.players ?? [];
  const choices: string[] = o.data?.positions ?? [];
  const reset = () => { setQ(""); setPlayer(null); setChangePositions(false); setPositions([]); setPool(""); setReason(""); };
  const pick = (p: { id: string; name: string; positions: string[] }) => { setPlayer(p); setPositions(p.positions); setQ(""); };
  const toggle = (code: string) => setPositions((cur) => (cur.includes(code) ? cur.filter((x) => x !== code) : [...cur, code]));
  const save = async () => {
    if (await o.send("POST", "players", { playerId: player?.id, positions: changePositions ? positions : null, pool: pool || null, reason }, "Override saved and posted to league chat")) reset();
  };
  return (
    <Tool title="Player Status and Position Overrides" help="playerOverrides" hint="For this league only. He shows as an override wherever he appears, so nobody takes it for real eligibility." compact={compact}>
      {o.data?.podium?.refused ? <div className="text-[13px] text-muted-foreground">{o.data.podium.refused}</div> : !player ? (
        <PlayerSearch leagueId={league.id} q={q} setQ={setQ} placeholder="Search a player" onPick={pick} />
      ) : (
        <>
          <div className="flex items-center justify-between gap-2 text-[13px] font-semibold">{player.name}<SmallButton variant="outline" onClick={reset}>Pick Another</SmallButton></div>
          <div className="mt-2"><Toggle label="Change His Positions" checked={changePositions} onChange={setChangePositions} /></div>
          {changePositions && (
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
              {choices.map((code) => <label key={code} className="inline-flex items-center gap-1.5 text-[13px]"><input type="checkbox" checked={positions.includes(code)} onChange={() => toggle(code)} />{code}</label>)}
            </div>
          )}
          <div className="mt-2"><div className={fieldHead}>Pool Status</div><select value={pool} onChange={(e) => setPool(e.target.value)} className={inputCls} aria-label="Pool Status"><option value="">Follow the league's pool</option><option value="in">In the pool</option><option value="out">Out of the pool</option></select></div>
          <ReasonField className="mt-2" value={reason} onChange={setReason} />
          <div className="mt-2 flex justify-end"><Btn disabled={o.busy || reasonProblem(reason) != null || (!pool && (!changePositions || !positions.length))} onClick={save}>Save Override</Btn></div>
        </>
      )}
      {list.length > 0 && (
        <div className="mt-3 divide-y divide-border rounded-md border border-border">
          {list.map((p) => (
            <UndoRow key={p.playerId} id={p.playerId} line={<>{p.name}: {p.change}</>} sub={<>Earned {p.earned.join(", ") || "none"}. {p.reason}</>} word="Clear" busy={o.busy} asking={clearing} setAsking={setClearing} onYes={async () => { await o.send("DELETE", `players/${encodeURIComponent(p.playerId)}`, undefined, "Override cleared"); }} />
          ))}
        </div>
      )}
    </Tool>
  );
}

/**
 * Waiver Dates: search a player no team holds, then set the time he
 * clears waivers, make him a free agent now, or put him on waivers until a time, with a reason. The server says what
 * his status is and moves the claims already in on him; Undo puts him back on the league's own rules.
 */
function WaiverDatesTool({ meta, compact }: { meta: Meta; compact?: boolean }) {
  const { league } = meta;
  const o = useOverrides(league.id);
  const Btn = compact ? BigButton : SmallButton;
  const [q, setQ] = useState("");
  const [player, setPlayer] = useState<{ id: string; name: string; positions: string[] } | null>(null);
  const [how, setHow] = useState<"until" | "clear">("until");
  const [when, setWhen] = useState("");
  const [reason, setReason] = useState("");
  const [undoing, setUndoing] = useState<string | null>(null);
  const status = useQuery<{ status: string; until: string | null; onTeam: boolean; set: boolean; claims: number }>({ queryKey: [`/api/hosted/leagues/${league.id}/fun/commish/waiver-dates/${player?.id ?? ""}`], enabled: !!player });
  const view = o.data?.waiverDates;
  const list: any[] = view?.list ?? [];
  const reset = () => { setQ(""); setPlayer(null); setHow("until"); setWhen(""); setReason(""); };
  const until = when ? zonedLocalToIso(when, ET_ZONE) : null;
  const save = async () => {
    if (await o.send("POST", "waiver-dates", { playerId: player?.id, clear: how === "clear", until: how === "clear" ? null : until, reason }, "Waiver date saved and posted to league chat")) reset();
  };
  return (
    <Tool title="Waiver Dates" help="waiverDates" hint="Set when a player clears waivers, make him a free agent now, or put him on waivers until a date. Every manager sees it marked as yours." compact={compact}>
      {view?.refused ? <div className="text-[13px] text-muted-foreground">{view.refused}</div> : !player ? (
        <PlayerSearch leagueId={league.id} q={q} setQ={setQ} placeholder="Search a player no team holds" freeOnly onPick={(p) => { setPlayer(p); setQ(""); }} />
      ) : (
        <>
          <div className="flex items-center justify-between gap-2 text-[13px] font-semibold">{player.name}<SmallButton variant="outline" onClick={reset}>Pick Another</SmallButton></div>
          {status.data && <div className="mt-1 text-[12px] text-muted-foreground">Now: {status.data.status}{status.data.set ? `. ${WAIVERS_SET_LINE}` : ""}.{status.data.claims ? ` ${status.data.claims} ${status.data.claims === 1 ? "claim is" : "claims are"} in on him.` : ""}</div>}
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <div><div className={fieldHead}>Waiver Status</div><select value={how} onChange={(e) => setHow(e.target.value as "until" | "clear")} className={inputCls} aria-label="Waiver Status"><option value="until">On waivers until a time</option><option value="clear" disabled={!status.data?.until}>Free agent now</option></select></div>
            {how === "until" && <div><div className={fieldHead}>Clears Waivers (Eastern)</div><input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} className={inputCls} aria-label="Clears Waivers" /></div>}
          </div>
          {how === "clear" && <div className="mt-1 text-[12px] text-muted-foreground">Claims already in on him are decided at the next waiver run. With none, any team can add him.</div>}
          <ReasonField className="mt-2" value={reason} onChange={setReason} />
          <div className="mt-2 flex justify-end"><Btn disabled={o.busy || reasonProblem(reason) != null || status.data?.onTeam || (how === "until" && !until)} onClick={save}>Save Waiver Date</Btn></div>
        </>
      )}
      {list.length > 0 && (
        <div className="mt-3 divide-y divide-border rounded-md border border-border">
          {list.map((w) => (
            <UndoRow key={w.playerId} id={w.playerId} line={<>{w.name}: {w.change}</>} sub={<>Was {w.was}. {w.reason}</>} word="Undo" busy={o.busy} asking={undoing} setAsking={setUndoing} onYes={async () => { await o.send("DELETE", `waiver-dates/${encodeURIComponent(w.playerId)}`, undefined, "Waiver date undone"); }} />
          ))}
        </div>
      )}
    </Tool>
  );
}

/**
 * Move Counts: pick a team and one of the counts the league limits,
 * then add to or take from what it has used, with a reason. The moves stay as they were made; the limits read the new
 * count in every path, and the team's managers see what is left. Undo takes a change back.
 */
function MoveCountsTool({ meta, compact }: { meta: Meta; compact?: boolean }) {
  const { league } = meta;
  const o = useOverrides(league.id);
  const Btn = compact ? BigButton : SmallButton;
  const [fid, setFid] = useState(meta.franchises[0]?.id ?? "");
  const [key, setKey] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [undoing, setUndoing] = useState<string | null>(null);
  const view = o.data?.moveCounts;
  const counts = useQuery<{ refused: string | null; counts: { key: string; label: string; counter: string; window: string; limit: number; made: number; adjustment: number; used: number; left: number }[] }>({ queryKey: [`/api/hosted/leagues/${league.id}/fun/commish/move-counts/${fid}`], enabled: !!fid && !view?.refused });
  const rows = counts.data?.counts ?? [];
  const chosen = rows.find((r) => r.key === key) ?? rows[0] ?? null;
  const list: any[] = view?.list ?? [];
  const save = async () => {
    if (!chosen) return;
    if (await o.send("POST", "move-counts", { franchiseId: fid, counter: chosen.counter, window: chosen.window, amount: Number(amount), reason }, "Move counts changed and posted to league chat")) { setAmount(""); setReason(""); counts.refetch(); }
  };
  return (
    <Tool title="Move Counts" help="moveCounts" hint="Add to or take from the adds or claims a team has used. The moves stay as they were made; the limits read the new count." compact={compact}>
      {view?.refused ? <div className="text-[13px] text-muted-foreground">{view.refused}</div> : (
        <>
          <div className="grid gap-2 sm:grid-cols-2">
            <div><div className={fieldHead}>Team</div><select value={fid} onChange={(e) => setFid(e.target.value)} className={inputCls} aria-label="Team">{meta.franchises.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></div>
            <div><div className={fieldHead}>Count</div><select value={chosen?.key ?? ""} onChange={(e) => setKey(e.target.value)} className={inputCls} aria-label="Count">{rows.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</select></div>
          </div>
          {rows.length > 0 && (
            <div className="mt-2 divide-y divide-border rounded-md border border-border">
              {rows.map((r) => (
                <div key={r.key} className="flex flex-wrap items-center gap-2 px-2.5 py-1.5 text-[13px]">
                  <span className="min-w-0 flex-1">{r.label}</span>
                  <span className="text-muted-foreground">{r.used} of {r.limit} used, {r.left} left{r.adjustment ? ` (${r.adjustment > 0 ? "+" : ""}${r.adjustment} by you)` : ""}</span>
                </div>
              ))}
            </div>
          )}
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <div><div className={fieldHead}>Change to Used</div><input type="number" step={1} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="-1 gives one back" className={inputCls} aria-label="Change to Used" /></div>
            <ReasonField value={reason} onChange={setReason} />
          </div>
          <div className="mt-2 flex justify-end"><Btn disabled={o.busy || !chosen || !amount || Number(amount) === 0 || reasonProblem(reason) != null} onClick={save}>Save Change</Btn></div>
        </>
      )}
      {list.length > 0 && (
        <div className="mt-3 divide-y divide-border rounded-md border border-border">
          {list.map((m) => (
            <UndoRow key={m.id} id={m.id} line={m.change} sub={m.reason} word="Undo" busy={o.busy} asking={undoing} setAsking={setUndoing} onYes={async () => { if (await o.send("DELETE", `move-counts/${m.id}`, undefined, "Change undone")) counts.refetch(); }} />
          ))}
        </div>
      )}
    </Tool>
  );
}

/** Weekly recap (hardening plan 5.2): read any week's recap and post it to chat. The job posts it on its own the morning after a week goes final. */
/** Pro for the Whole League. The server says whether this league can buy it; when it cannot, nothing draws. */
function LeagueProTool({ leagueId, compact }: { leagueId: string; compact?: boolean }) {
  const view = useQuery<LeagueProResponse>({ queryKey: [`/api/hosted/leagues/${leagueId}/league-pro`] });
  if (!view.data?.ready) return null;
  return (
    <Tool title="Pro for the Whole League" hint={`Buy ${siteName()} Pro seats for your league and choose who holds each one: no ads and every tool on the site. Billed once a year until you cancel.`} compact={compact}>
      <LeagueProPanel leagueId={leagueId} view={view.data.view} onChanged={() => view.refetch()} />
    </Tool>
  );
}

function RecapTool({ leagueId, compact }: { leagueId: string; compact?: boolean }) {
  const [week, setWeek] = useState("1");
  const [text, setText] = useState<string | null>(null);
  const [posted, setPosted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  // The recap on screen is the one that posts: another week's text goes away until that week is read.
  const changeWeek = (next: string) => { setWeek(next); setText(null); setPosted(false); setMsg(null); };
  const load = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await apiRequest("GET", `/api/hosted/leagues/${leagueId}/fun/recap/week?week=${encodeURIComponent(week)}`);
      const j = await r.json();
      setText(j.text || null); setPosted(Boolean(j.posted));
      if (!j.text) setMsg("That week has no matchups yet.");
    } catch (e: any) { setMsg(errMsg(e)); } finally { setBusy(false); }
  };
  const post = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/recap/post`, { week: Number(week) });
      const j = await r.json();
      setPosted(true); setMsg(`Posted to chat. ${j.sent ?? 0} members were notified.`);
    } catch (e: any) { setMsg(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Tool title="Weekly Recap" hint="The recap posts itself the morning after a week goes final. Read any week here, or post it yourself." compact={compact}>
      <div className="flex flex-wrap items-center gap-2">
        <input className={`${inputCls} w-20`} inputMode="numeric" value={week} disabled={busy} onChange={(e) => changeWeek(e.target.value)} aria-label="Week" />
        <SmallButton variant="outline" onClick={load} disabled={busy}>Read the Recap</SmallButton>
        {text && <SmallButton onClick={post} disabled={busy || posted}>{posted ? "Posted to Chat" : "Post to Chat"}</SmallButton>}
      </div>
      {text && <div className="mt-2 whitespace-pre-wrap text-[13px]">{text}</div>}
      {msg && <div className="mt-2 text-[12px] text-muted-foreground">{msg}</div>}
    </Tool>
  );
}

/** The FanRanked One and Done pool (playoff readiness C6): one public October pool per season, prefilled per spec 3.7, one press for an admin. */
function PoolTool({ seasonYear, compact }: { seasonYear: number; compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<{ number: number; name: string; already: boolean } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const make = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await apiRequest("POST", "/api/hosted/admin/oad-pool", { seasonYear });
      const j = await r.json();
      setMade({ number: j.number, name: j.name, already: !!j.already });
    } catch (e: any) { setMsg(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Tool title={`${siteName()} Pool`} hint="The public One and Done pool for October: open join, no cap, free entry, $100 to first place if 100 join. Listed on the public leagues page the moment it exists." compact={compact}>
      {made ? (
        <div className="text-[13px]">{made.already ? "The pool already exists" : "The pool is made"}: <a className="font-semibold text-primary" href={`/leagues/fun/${made.number}`}>{made.name}</a>. Open it and press Open picks when the field is set.</div>
      ) : (
        <SmallButton disabled={busy} onClick={make}>Make the {siteName()} Pool</SmallButton>
      )}
      {msg && <div className="mt-2 text-[12px] text-muted-foreground">{msg}</div>}
    </Tool>
  );
}

