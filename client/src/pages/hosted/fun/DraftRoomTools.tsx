/**
 * Draft room parity tools, kept out of FunDraftRoom.tsx so the room stays readable:
 * the commissioner's seat swap, the automated draft, and trading a pick from the board;
 * the draft settings a commissioner can change before the start; (Nov 2026) Set Clock while it runs; and (draft room
 * overhaul #12, Nov 2 2026) the order tools, shared by the classic room's Board tab and the live room's Draft Order sheet.
 */
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AUTO_DRAFT_TEAMS_TITLE, autoDraftTeamRows, autoDraftTeamsIntro, DRAFT_ROUNDS_MAX, DRAFT_ROUNDS_MIN, draftOptionsOf, isSlowDraft, orderKindOf, roomPickTradable, reversalRoundChoices, reversalRoundOf, roundsProblem } from "@shared/hosted/draftMath";
import { DRAFT_SETTINGS_COPY, autopilotChoices, autopilotStandardLine, autopilotValueOf, draftSettingsTools } from "@shared/hosted/draftSettingsSheet";
import { SETTINGS_HELP } from "@shared/hosted/settingsHelp";
import { keepersFillLastPicks } from "@shared/hosted/keeperCost";
import { overallLabel } from "@shared/mockDraft/trades";
import { isSeasonKind } from "@shared/hosted/funRules";
import { clockText } from "@shared/hosted/funDraftClock";
import { setClockChoices, setClockNote } from "@shared/hosted/setClock";
import { LOTTERY_COPY, ODDS_STYLES, ODDS_STYLE_LABELS, lotteryDefaults, lotteryOdds } from "@shared/hosted/lottery";
import { lotteryNote } from "@/components/draft/room/draftOrderView";
import { orderPanelNote } from "@shared/hosted/draftOrderView";
import { TradeTable } from "./TradeTable";
import { tableInit } from "./tradeInit";
import type { PanelCtx } from "./TradesPanel";
import type { useDraftRoom } from "./FunDraftRoom";
import { BigButton, SheetActions, SmallButton } from "./AppShell";
import { Sheet, Field, Select, Toggle, inputCls } from "./Sheet";
import { useGrandPrizeHold } from "@/lib/siteContest";
import { DraftRoomWarning } from "./DraftRoomWarning";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/errMsg";

type Room = ReturnType<typeof useDraftRoom>;

/**
 * Commissioner: the draft's shape before the first pick: rounds (roster spots in an auction), and in a
 * dynasty snake draft whether the order flips each round and the reversal round; how many missed picks in
 * a row put a team on auto-draft, and whether a live draft picks at once for a team with nobody in the room. The server
 * checks and saves it.
 */
export function DraftSettingsSheet({ r, onClose }: { r: Room; onClose: () => void }) {
  const d = r.d!;
  const qc = useQueryClient();
  const [rounds, setRounds] = useState(String(d.rounds));
  const [order, setOrder] = useState<"snake" | "linear">(orderKindOf(d));
  const [reversal, setReversal] = useState<number | null>(reversalRoundOf(d));
  const [skip, setSkip] = useState(!!draftOptionsOf(d).skipOnExpiry);
  const [equal, setEqual] = useState(!!draftOptionsOf(d).equalRosters);
  const [autopilot, setAutopilot] = useState(autopilotValueOf(d));
  const [absent, setAbsent] = useState(!!draftOptionsOf(d).pickForAbsent);
  const { toast } = useToast();
  // The Grand Prize draft warning: a change that takes a league built for the Open out of it is held for a confirm.
  const hold = useGrandPrizeHold((e) => toast({ title: "Not done", description: errMsg(e), variant: "destructive" }));
  const busy = hold.busy;
  const tools = draftSettingsTools(d, { seasonLeague: isSeasonKind(r.data?.league?.kind), auction: r.isAuction });
  const orderTools = tools.order;
  const skipTool = tools.skipOnExpiry;
  const equalTool = tools.equalRosters;
  // A skipped pick waits for its manager, so picking at once for an absent one is off while Skip is on.
  const skipOn = skipTool && skip;
  const n = Number(rounds);
  const roundsBad = roundsProblem(n, tools.roundsLabel);
  const ok = !roundsBad;
  const save = () => hold.run(async (confirm) => {
    const body = { rounds: n, ...(orderTools ? { order, reversalRound: order === "snake" ? reversal : null } : {}), ...(skipTool ? { skipOnExpiry: skip } : {}), ...(equalTool ? { equalRosters: equal } : {}), ...(tools.autopilot ? { autopilot } : {}), ...(tools.pickForAbsent ? { pickForAbsent: absent && !skipOn } : {}) };
    await apiRequest("PUT", `/api/hosted/drafts/${d.id}/settings`, confirm ? { ...body, confirmGrandPrize: true } : body);
    toast({ title: "Draft settings saved" });
    r.refresh();
    if (d.leagueId) qc.invalidateQueries({ predicate: (q) => typeof q.queryKey[0] === "string" && (q.queryKey[0] as string).startsWith(`/api/hosted/leagues/${d.leagueId}`) });
    onClose();
  });
  return (
    <Sheet title={DRAFT_SETTINGS_COPY.title} onClose={onClose}>
      <div className="text-[13px] text-muted-foreground">{DRAFT_SETTINGS_COPY.intro}</div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Field label={tools.roundsLabel}><input type="number" min={DRAFT_ROUNDS_MIN} max={DRAFT_ROUNDS_MAX} value={rounds} onChange={(e) => setRounds(e.target.value)} className={inputCls} /></Field>
        {orderTools && <Field label={DRAFT_SETTINGS_COPY.order}><Select value={order} onChange={(v) => setOrder(v as "snake" | "linear")}><option value="snake">{DRAFT_SETTINGS_COPY.snake}</option><option value="linear">{DRAFT_SETTINGS_COPY.linear}</option></Select></Field>}
      </div>
      {orderTools && order === "snake" && <Field label={DRAFT_SETTINGS_COPY.reversal} className="mt-2"><Select value={String(reversal ?? "")} onChange={(v) => setReversal(v ? Number(v) : null)}><option value="">{DRAFT_SETTINGS_COPY.reversalNone}</option>{reversalRoundChoices(n).map((x) => <option key={x} value={x}>Round {x}</option>)}</Select></Field>}
      {skipTool && <div className="mt-2"><Toggle label={DRAFT_SETTINGS_COPY.skipOnExpiry} hint={DRAFT_SETTINGS_COPY.skipOnExpiryHint} checked={skip} onChange={setSkip} /></div>}
      {tools.autopilot && <Field label={SETTINGS_HELP.autopilotMisses.label} help="autopilotMisses" hint={autopilotStandardLine({ slow: isSlowDraft(d), skips: skipOn })} className="mt-2"><Select value={autopilot} onChange={setAutopilot}>{autopilotChoices().map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select></Field>}
      {tools.pickForAbsent && <div className="mt-2"><Toggle label={SETTINGS_HELP.pickForAbsent.label} help="pickForAbsent" hint={skipOn ? DRAFT_SETTINGS_COPY.pickForAbsentWithSkip : DRAFT_SETTINGS_COPY.pickForAbsentHint} checked={absent && !skipOn} disabled={skipOn} onChange={setAbsent} /></div>}
      {equalTool && <div className="mt-2"><Toggle label={DRAFT_SETTINGS_COPY.equalRosters} hint={DRAFT_SETTINGS_COPY.equalRostersHint} checked={equal} onChange={setEqual} /></div>}
      {roundsBad && <div className="mt-2 text-[12px] text-destructive">{roundsBad}</div>}
      {!roundsBad && <DraftRoomWarning leagueId={d.leagueId} type={d.type} rounds={n} />}
      <SheetActions><BigButton variant="outline" onClick={onClose}>Cancel</BigButton><BigButton onClick={() => { void save(); }} disabled={busy || !ok}>{busy ? "Saving" : DRAFT_SETTINGS_COPY.save}</BigButton></SheetActions>
      {hold.dialog}
    </Sheet>
  );
}

/**
 * Commissioner: the picks a missed clock left owed (Skip the Pick When the Clock Expires). Each can go to the room's
 * Draft buttons for a player the commissioner names, be filled as the clock would, or be forfeited. Left alone, each
 * comes up once more after the board's last pick, so nothing here is needed for the draft to finish.
 */
export function OwedPicksSheet({ r, onClose, onDraft }: { r: Room; onClose: () => void; onDraft: (pickNo: number) => void }) {
  const d = r.d!;
  const n = d.draftOrder.length;
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<number | null>(null);
  const run = async (pickNo: number, action: "auto" | "forfeit") => {
    setBusy(true);
    const out = await r.act("POST", `/api/hosted/drafts/${d.id}/owed/${action}`, { pickNo }, action === "auto" ? "Pick filled" : "Pick forfeited");
    setBusy(false);
    setAsking(null);
    if (out) r.refresh();
  };
  return (
    <Sheet title="Owed Picks" onClose={onClose}>
      <div className="text-[13px] text-muted-foreground">The clock ran out on these picks. Left alone, each comes up once more after the last pick, and a second miss autopicks.</div>
      {r.owed.length === 0 && <div className="mt-3 text-[13px]">No picks are owed.</div>}
      <ul className="mt-3 grid gap-2">
        {r.owed.map((pn) => {
          const team = r.fname.get(r.ownerOf(pn)) ?? "A team";
          return (
            <li key={pn} className="rounded-md border border-border bg-background px-3 py-2" data-testid={`owed-pick-${pn}`}>
              <div className="text-[13px] font-semibold">Pick {overallLabel(pn, n)}, {team}</div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                <SmallButton variant="outline" disabled={busy} onClick={() => onDraft(pn)}>Draft for Team</SmallButton>
                <SmallButton variant="outline" disabled={busy} onClick={() => { void run(pn, "auto"); }}>Auto-Pick</SmallButton>
                {asking === pn
                  ? <SmallButton variant="outline" disabled={busy} onClick={() => { void run(pn, "forfeit"); }}>Yes, Forfeit</SmallButton>
                  : <SmallButton variant="outline" disabled={busy} onClick={() => setAsking(pn)}>Forfeit</SmallButton>}
              </div>
            </li>
          );
        })}
      </ul>
      <SheetActions><BigButton variant="outline" onClick={onClose}>Close</BigButton></SheetActions>
    </Sheet>
  );
}

/**
 * Commissioner: Set Clock (draft room overhaul, Nov 2026; board PhoneCommish). The lengths this draft may run
 * (setClockChoices: its live or slow mode's presets and its own clock, the current one chosen), and whether the pick
 * on the clock starts over on the new one (off by default). The server checks and saves it (setDraftPickClock); the
 * room hears it in chat.
 */
export function SetClockSheet({ r, onClose }: { r: Room; onClose: () => void }) {
  const d = r.d!;
  const league = { kind: r.data?.league?.kind ?? null, settings: r.data?.league?.settings };
  const choices = setClockChoices(d, league);
  const [secs, setSecs] = useState<number>(d.pickClockSeconds);
  const [restart, setRestart] = useState(false);
  const [busy, setBusy] = useState(false);
  const paused = d.status === "paused";
  const save = async () => {
    setBusy(true);
    const out = await r.act("POST", `/api/hosted/drafts/${d.id}/clock`, { seconds: secs, restart }, "Pick clock set");
    setBusy(false);
    if (out) { r.refresh(); onClose(); }
  };
  return (
    <Sheet title="Set Clock" onClose={onClose}>
      <div className="text-[13px] text-muted-foreground" data-testid="set-clock-note">{setClockNote(d)}</div>
      <Field as="div" label="Pick Clock" className="mt-3">
        <div role="radiogroup" aria-label="Pick Clock" className="flex flex-wrap gap-1.5" data-testid="set-clock-choices">
          {choices.map((s) => (
            <button key={s} type="button" role="radio" aria-checked={s === secs} onClick={() => setSecs(s)}
              className={`h-11 min-w-[64px] rounded-md border px-3 text-[13px] font-semibold ${s === secs ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background"}`}
              data-testid={`set-clock-${s}`}>{clockText(s)}</button>
          ))}
        </div>
      </Field>
      <label className="mt-3 flex min-h-11 items-center justify-between gap-3 rounded-md border border-border bg-background px-3 py-1 text-[13px]">
        <span>Also restart this pick at the new clock</span>
        <input type="checkbox" checked={restart} onChange={(e) => setRestart(e.target.checked)} className="h-5 w-5 shrink-0 accent-[hsl(var(--primary))]" data-testid="set-clock-restart" />
      </label>
      {paused && restart && <div className="mt-1.5 text-[12px] text-muted-foreground">The draft is paused. The pick starts over when you resume it.</div>}
      <SheetActions>
        <BigButton variant="outline" onClick={onClose}>Cancel</BigButton>
        <BigButton onClick={save} disabled={busy || (secs === d.pickClockSeconds && !restart)}>{busy ? "Saving" : "Set Clock"}</BigButton>
      </SheetActions>
    </Sheet>
  );
}

/** Commissioner: trade two teams' seats in the round-one order (swapDraftSeats). Picks already made stay with their team. */
export function SeatSwapSheet({ r, onClose }: { r: Room; onClose: () => void }) {
  const d = r.d!;
  const [a, setA] = useState(d.draftOrder[0] ?? "");
  const [b, setB] = useState(d.draftOrder[1] ?? "");
  const [busy, setBusy] = useState(false);
  const seat = (fid: string) => d.draftOrder.indexOf(fid) + 1;
  const go = async () => {
    setBusy(true);
    const out = await r.act("POST", `/api/hosted/drafts/${d.id}/swap-seats`, { franchiseA: a, franchiseB: b }, "Seats swapped");
    setBusy(false);
    if (out) { r.refresh(); onClose(); }
  };
  const options = d.draftOrder.map((fid) => <option key={fid} value={fid}>{seat(fid)}. {r.fname.get(fid) ?? "Team"}</option>);
  return (
    <Sheet title="Swap Draft Seats" onClose={onClose}>
      <div className="text-[13px] text-muted-foreground">The two teams trade places in the order from the next open pick on. Picks already made stay with the team that made them. Mid-round, swap two teams that have both picked this round or that both still have to.</div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Field label="Team"><Select value={a} onChange={setA}>{options}</Select></Field>
        <Field label="Swap With"><Select value={b} onChange={setB}>{options}</Select></Field>
      </div>
      <SheetActions><BigButton variant="outline" onClick={onClose}>Cancel</BigButton><BigButton onClick={go} disabled={busy || !a || !b || a === b}>Swap Seats</BigButton></SheetActions>
    </Sheet>
  );
}

/**
 * Commissioner: Auto-Draft for any team. A team with no manager starts on it, so nobody waits out a full
 * clock for a seat nobody is in; off lets the commissioner pick for that team by hand, and on covers a manager who is
 * not there. Each switch saves at once (the engine's setAutoDraft, through the manager's own route with the team named).
 */
export function AutoDraftTeamsSheet({ r, onClose }: { r: Room; onClose: () => void }) {
  const d = r.d!;
  const [busy, setBusy] = useState<string | null>(null);
  const rows = autoDraftTeamRows(d, r.data?.franchises ?? []);
  const set = async (franchiseId: string, on: boolean) => {
    setBusy(franchiseId);
    const out = await r.act("POST", `/api/hosted/drafts/${d.id}/auto-draft`, { on, franchiseId }, on ? "Auto-Draft is on for that team" : "Auto-Draft is off for that team");
    setBusy(null);
    if (out) r.refresh();
  };
  return (
    <Sheet title={AUTO_DRAFT_TEAMS_TITLE} onClose={onClose}>
      <div className="text-[13px] text-muted-foreground">{autoDraftTeamsIntro()}</div>
      <div className="mt-3 grid gap-1.5" data-testid="auto-draft-teams">
        {rows.map((t) => <Toggle key={t.id} label={t.label} hint={t.note || undefined} checked={t.on} disabled={busy != null} onChange={(on) => { void set(t.id, on); }} />)}
      </div>
      <SheetActions><BigButton variant="outline" onClick={onClose}>Close</BigButton></SheetActions>
    </Sheet>
  );
}

/** Can I offer this pick in a trade from the room? Open picks with a pick row, in a league with a team of mine. */
export function canTradePick(r: Room, pickNo: number): boolean {
  return roomPickTradable(r.data?.pickRows?.[pickNo], { picked: r.byPick.has(pickNo), hasTeam: !!r.data?.myFranchiseId, status: r.d?.status, seasonLeague: !!r.data?.league?.settings });
}

/** The trade table opened on one pick: mine goes out to a team I choose, theirs comes to me. */
export function PickTradeTable({ r, pickNo, onClose }: { r: Room; pickNo: number; onClose: () => void }) {
  const league = r.data!.league!;
  const me = r.data!.myFranchiseId!;
  const row = r.data!.pickRows![pickNo];
  const picks = useQuery<any>({ queryKey: [`/api/hosted/leagues/${league.id}/picks/values`], staleTime: 5 * 60_000 });
  const init = useMemo(() => row.franchiseId === me
    ? tableInit({ me, assets: [{ kind: "pick", pickId: row.pickId, from: me, to: "" }] })
    : tableInit({ me, partner: row.franchiseId, assets: [{ kind: "pick", pickId: row.pickId, from: row.franchiseId, to: me }] }), [row.pickId, row.franchiseId, me]);
  const ctx: PanelCtx = { leagueId: league.id, seasonYear: Number(league.seasonYear), isCommissioner: !!r.data!.isCommissioner, myFranchiseId: me, franchises: r.data!.franchises.map((f) => ({ id: f.id, name: f.name })), settings: league.settings ?? {}, leagueName: league.name, kind: league.kind ?? undefined, leagueType: league.leagueType ?? null, state: league.state ?? undefined };
  if (picks.isLoading) return null;
  return <TradeTable ctx={ctx} init={init} picks={picks.data?.picks ?? []} onClose={() => { onClose(); r.refresh(); }} />;
}

/** Commissioner: fill the whole board now, each team from its queue and then best available. Confirmed here, not in a browser dialog. */
export function AutoDraftSheet({ r, onClose }: { r: Room; onClose: () => void }) {
  const d = r.d!;
  const [busy, setBusy] = useState(false);
  // DR8: No Cost keepers take their teams' last picks, not a round each one costs.
  const lastPicks = keepersFillLastPicks(r.data?.league?.settings);
  const queued = r.data?.keeperSlots ? ` ${r.data.keeperSlots} keeper${r.data.keeperSlots === 1 ? "" : "s"} take their ${lastPicks ? "teams' last picks" : "rounds"} first.` : "";
  const go = async () => {
    setBusy(true);
    // The automated draft starts the draft, so it may wait on the keeper confirm (KeeperCutHold.tsx, drawn by the Commissioner menu).
    await r.keeperCut.post(`/api/hosted/drafts/${d.id}/run-auto`, {}, "Draft complete", () => { r.refresh(); onClose(); });
    setBusy(false);
  };
  return (
    <Sheet title="Run Automated Draft" onClose={onClose}>
      <div className="text-[13px]">Every pick is made now, {d.rounds} rounds for {d.draftOrder.length} teams. Each team drafts from its queue first, then the best available player by consensus rank.{queued}</div>
      <div className="mt-2 text-[12px] text-muted-foreground">The draft ends and the players go onto rosters.</div>
      <SheetActions><BigButton variant="outline" onClick={onClose}>Cancel</BigButton><BigButton onClick={go} disabled={busy}>{busy ? "Drafting" : "Run the Draft"}</BigButton></SheetActions>
    </Sheet>
  );
}

/**
 * Draft order tools on a scheduled draft (plan 4.2): the order everyone sees, and the commissioner's hand order, shuffle,
 * reverse standings and lottery. The classic room draws it on its Board tab. The live room (draft room overhaul #12)
 * draws it in its Draft Order sheet (`sheet`): no title row of its own, rows to the sheet's edges, 44px buttons on a
 * phone, and Run a Lottery hands over to the lottery sheet (one sheet at a time) instead of opening one inside.
 */
export function OrderPanel({ r, compact, sheet }: { r: Room; compact?: boolean; sheet?: { onLottery: () => void } }) {
  const d = r.d!; const pad = sheet ? "-mx-5 px-5" : compact ? "px-4" : "px-6";
  const commish = !!r.data?.isCommissioner && d.status === "scheduled";
  const [lottery, setLottery] = useState(false);
  const [busy, setBusy] = useState(false);
  const order = d.draftOrder;
  const log = r.data?.orderLog ?? null;
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: [`/api/hosted/drafts/${d.id}`] });
  const run = async (path: string, body: any, ok: string) => { setBusy(true); try { const x = await r.act(path.startsWith("PUT ") ? "PUT" : "POST", `/api/hosted/drafts/${d.id}/${path.replace(/^PUT /, "")}`, body, ok); if (x) refresh(); } finally { setBusy(false); } };
  const move = (i: number, dir: -1 | 1) => { const a = [...order]; const j = i + dir; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; void run("PUT order", { order: a }, "Order saved"); };
  // A random order waits for a full league; until the draw the rows are seats, not picks, so no numbers.
  const claimed = ((r.data?.franchises ?? []) as { userId?: string | null }[]).filter((f) => !!f.userId).length;
  const { pending, note } = orderPanelNote(d, { log, claimed, kind: r.data?.league?.kind, openSeats: r.data?.league?.openSeats, sheet: !!sheet, hostOrder: r.data?.hostOrder ?? null });
  const openLottery = () => (sheet ? sheet.onLottery() : setLottery(true));
  // The sheet's buttons are the phone's 44px tap target; the classic room keeps its own sizes.
  const tap = sheet ? "max-md:h-11 max-md:px-4" : "";
  return (
    <div className={sheet ? "" : "border-b border-border"} data-testid="order-panel">
      {!sheet && <div className={`${pad} flex items-center justify-between gap-2 pt-3`}><span className="font-display text-[18px] leading-none">{r.isAuction ? "Nomination order" : "Draft order"}</span>{d.status !== "scheduled" && <span className="text-[11px] text-muted-foreground">locked</span>}</div>}
      <div className={`${pad} pb-2 ${sheet ? "" : "pt-1"} text-[12px] text-muted-foreground`} data-testid="order-how">{note}</div>
      {commish && (
        <div className={`${pad} flex flex-wrap gap-1.5 pb-2`}>
          <SmallButton variant="outline" disabled={busy} onClick={() => run("order/randomize", {}, "Order shuffled")} className={tap}>Shuffle</SmallButton>
          <SmallButton variant="outline" disabled={busy} onClick={() => run("order/standings", {}, "Worst team picks first")} className={tap}>Reverse Standings</SmallButton>
          {r.data?.bracketOrderTool && <SmallButton variant="outline" disabled={busy} onClick={() => run("order/brackets", {}, "Ordered from the brackets")} className={tap}>From the Brackets</SmallButton>}
          <SmallButton variant="outline" disabled={busy} onClick={openLottery} className={tap}>Run a Lottery</SmallButton>
        </div>
      )}
      {order.map((fid, i) => { const note = lotteryNote(log, fid); return (
        <div key={fid} className={`flex items-center gap-2 border-b border-border/70 ${pad} py-2 text-[13px] ${i % 2 ? "bg-card" : ""}`} data-testid={`order-row-${i + 1}`}>
          <span className="w-6 tabular-nums text-muted-foreground">{pending ? "-" : i + 1}</span>
          <span className={`min-w-0 flex-1 break-words ${fid === r.data?.myFranchiseId ? "font-bold text-primary" : "font-semibold"}`}>{r.fname.get(fid)}{note != null && <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">{note}</span>}</span>
          {commish && <><SmallButton variant="outline" disabled={busy || i === 0} onClick={() => move(i, -1)} className={tap}>Up</SmallButton><SmallButton variant="outline" disabled={busy || i === order.length - 1} onClick={() => move(i, 1)} className={tap}>Down</SmallButton></>}
        </div>
      ); })}
      {!sheet && lottery && <LotterySheet r={r} onClose={() => setLottery(false)} />}
    </div>
  );
}

/** Commissioner: draw the order by lottery (plan 4.2), the odds previewed before the draw. */
export function LotterySheet({ r, onClose }: { r: Room; onClose: () => void }) {
  const d = r.d!; const n = d.draftOrder.length;
  const start = lotteryDefaults(n);
  const [teams, setTeams] = useState(String(start.teams));
  const [style, setStyle] = useState<string>(start.style);
  const [drawn, setDrawn] = useState(String(start.drawn));
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const t = Math.max(2, Math.min(n, Number(teams) || 2));
  const odds = lotteryOdds(t, style as any);
  const run = async () => { setBusy(true); try { const x = await r.act("POST", `/api/hosted/drafts/${d.id}/order/lottery`, { teams: t, style, drawn: Math.max(1, Math.min(t, Number(drawn) || 1)) }, "Lottery drawn"); if (x) { qc.invalidateQueries({ queryKey: [`/api/hosted/drafts/${d.id}`] }); onClose(); } } finally { setBusy(false); } };
  return (
    <Sheet title={LOTTERY_COPY.title} onClose={onClose}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label={LOTTERY_COPY.teams} hint={LOTTERY_COPY.teamsHint}><input type="number" min={2} max={n} value={teams} onChange={(e) => setTeams(e.target.value)} className={inputCls} /></Field>
        <Field label={LOTTERY_COPY.drawn} hint={LOTTERY_COPY.drawnHint}><input type="number" min={1} max={t} value={drawn} onChange={(e) => setDrawn(e.target.value)} className={inputCls} /></Field>
        <Field label={LOTTERY_COPY.odds}><Select value={style} onChange={setStyle}>{ODDS_STYLES.map((s) => <option key={s} value={s}>{ODDS_STYLE_LABELS[s]}</option>)}</Select></Field>
      </div>
      <div className="mt-3 text-[11px] font-bold text-muted-foreground">{LOTTERY_COPY.oddsHead}</div>
      <div className="mt-1 flex flex-wrap gap-1.5 text-[12px]">{odds.map((o, i) => <span key={i} className="rounded-md border border-border px-2 py-1 tabular-nums">{i + 1}: {o}%</span>)}</div>
      <div className="mt-2 text-[12px] text-muted-foreground">{LOTTERY_COPY.note}</div>
      <SheetActions>
        <BigButton variant="outline" onClick={onClose}>Cancel</BigButton>
        <BigButton onClick={run} disabled={busy}>{busy ? "Drawing" : LOTTERY_COPY.button}</BigButton>
      </SheetActions>
    </Sheet>
  );
}

/**
 * Commissioner, live room (draft room overhaul #12): Draft Order from the Commissioner menu's Seats and Picks group, beside
 * Swap Seats and Draft Settings. The order tools as the classic room's Board tab has them; every change saves at once and
 * the room hears it (order_set), so Done only closes. Run a Lottery opens the lottery sheet in its place.
 */
export function DraftOrderSheet({ r, onClose, onLottery }: { r: Room; onClose: () => void; onLottery: () => void }) {
  return (
    <Sheet title={r.isAuction ? "Nomination Order" : "Draft Order"} onClose={onClose}>
      <OrderPanel r={r} sheet={{ onLottery }} />
      <div className="mt-3"><BigButton variant="outline" onClick={onClose}>Done</BigButton></div>
    </Sheet>
  );
}
