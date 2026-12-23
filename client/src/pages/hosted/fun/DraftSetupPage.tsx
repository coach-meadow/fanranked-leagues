/**
 * Draft Setup: the commissioner's page that Schedule the Draft opens for a
 * season-long league, as a League screen (`?tab=league&view=draftSetup`). Setup holds the six choices, Picks Board
 * shows the draft they make on the league's own picks, and the rail sums it up with the buttons. Every rule, figure and
 * sentence comes from shared/hosted/draftSetupPage.ts; this file only draws them and sends the request.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useLocation } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/errMsg";
import { invalidateLeague } from "./leagueKeys";
import { inputCls } from "./Sheet";
import { KeeperTag, PickTeamKey, pickChipStyle } from "@/components/leagues/picks/PickChipGrid";
import { useGrandPrizeHold } from "@/lib/siteContest";
import { useKeeperCutHold, withKeeperConfirm } from "./KeeperCutHold";
import { goWithin } from "./SetupChecklist";
import { DRAFT_BOARD_CHOICES } from "@shared/hosted/draftForm";
import { DAY_SHORT, ET_ZONE, TIME_ZONES, timeZoneLabel } from "@shared/hosted/etTime";
import { autopilotChoices } from "@shared/hosted/draftSettingsSheet";
import { AUCTION_BIDDING_CHOICES } from "@shared/hosted/auction";
import type { PoolBoard } from "@shared/hosted/preDraft";
import {
  FORMAT_CHIPS, OFFLINE_LINE, ORDER_CHIPS, PASSING_LINE, PLACE_CARDS, STYLE_CARDS, boardColumns, boardLine, boardNote, formatLocked, heldFacts, heldRoundsNote, KEEPER_RULE_HREF, typePatch, declaredLine, fixChoices, fullAtLine, openSpotsCell, sectionNumbers,
  keepersCell, keepersLine, keepersUsePicksWarning, lengthCards, lengthLine, orderFromChips, orderFromNote, orderLine, picksBoard,
  plainRule, roundsNote, setupCta, setupDatesLine, setupDraftName, setupRequest, setupStart, setupSummary, setupToSave, typeCards,
  type BoardCell, type DraftSetupChoices, type DraftSetupFacts, type SetupCard,
} from "@shared/hosted/draftSetupPage";

const browserZone = () => { try { const z = Intl.DateTimeFormat().resolvedOptions().timeZone || ET_ZONE; return TIME_ZONES.some(([k]) => k === z) ? z : ET_ZONE; } catch { return ET_ZONE; } };

const CARD = "rounded-lg border border-border bg-background p-[18px]";
const TITLE = "font-display text-[22px] leading-none";
const SUB = "mb-3 mt-1 text-muted-foreground";
const LABEL = "w-[190px] font-semibold";
const OPT_ON = "border-[1.5px] border-primary bg-primary/10";
const OPT_OFF = "border-[1.5px] border-border bg-background";

/** A choice card: title and the line under it. */
function OptionCard<V extends string>({ o, on, onPick }: { o: SetupCard<V>; on: boolean; onPick: () => void }) {
  return (
    <button type="button" onClick={onPick} disabled={o.disabled} aria-pressed={on}
      className={`rounded-md px-3 py-2.5 text-left text-foreground disabled:cursor-not-allowed disabled:opacity-50 ${on ? OPT_ON : OPT_OFF}`}>
      <div className="font-bold">{o.label}</div>
      <div className="mt-0.5 text-[12px] text-muted-foreground">{o.sub}</div>
    </button>
  );
}

/** A small choice chip. */
function Chip({ on, onPick, children, disabled }: { on: boolean; onPick: () => void; children: ReactNode; disabled?: boolean }) {
  return (
    <button type="button" onClick={onPick} disabled={disabled} aria-pressed={on}
      className={`rounded-md px-[11px] py-[7px] text-foreground disabled:cursor-not-allowed disabled:opacity-50 ${on ? `${OPT_ON} font-semibold` : `${OPT_OFF} font-medium`}`}>{children}</button>
  );
}

/** A row with the 190px label column. */
function Row({ label, children, top = true }: { label: string; children: ReactNode; top?: boolean }) {
  return (
    <div className="flex flex-wrap items-start gap-2.5">
      <div className={`${LABEL} ${top ? "pt-2" : ""}`}>{label}</div>
      <div className="min-w-0 flex-[1_1_360px]">{children}</div>
    </div>
  );
}

/** A checkbox row in More Draft Options. */
function Check({ label, on, set, hint, disabled }: { label: string; on: boolean; set: (v: boolean) => void; hint?: string; disabled?: boolean }) {
  return (
    <label className="flex min-h-10 items-center justify-between gap-3 rounded-md border border-border bg-background px-3 py-1">
      <span><span className="font-semibold">{label}</span>{hint && <span className="block text-[12px] text-muted-foreground">{hint}</span>}</span>
      <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => set(e.target.checked)} className="h-5 w-5 shrink-0 accent-[hsl(var(--primary))] disabled:opacity-60" />
    </label>
  );
}

function FieldBox({ label, children }: { label: string; children: ReactNode }) {
  return <label className="flex flex-col gap-1 font-semibold">{label}{children}</label>;
}
const FIELD_INPUT = "h-10 w-full rounded-md border border-input bg-background px-2 text-[13px] font-normal text-foreground";

export function DraftSetupPage({ leagueId }: { leagueId: string }) {
  const q = useQuery<DraftSetupFacts>({ queryKey: [`/api/hosted/leagues/${leagueId}/draft-setup`], staleTime: 60_000 });
  if (q.isLoading) return <div className="py-10 text-center text-muted-foreground">Loading the draft setup</div>;
  if (q.error || !q.data) return <div className="py-10 text-center text-muted-foreground">{q.error ? errMsg(q.error) : "No setup to show."}</div>;
  return <DraftSetupBody leagueId={leagueId} facts={q.data} />;
}

function DraftSetupBody({ leagueId, facts: f }: { leagueId: string; facts: DraftSetupFacts }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [, navigate] = useLocation();
  const [c, setC] = useState<DraftSetupChoices>(() => setupStart(f, browserZone()));
  const [view, setView] = useState<"setup" | "board">("setup");
  const [assumeMilb, setAssumeMilb] = useState(f.keepers.minorsAssume);
  const [more, setMore] = useState(false);
  const [startLocal, setStartLocal] = useState(() => (f.dates.draftDate && f.dates.draftDate >= new Date().toISOString().slice(0, 10) ? `${f.dates.draftDate}T19:00` : ""));
  const [refusal, setRefusal] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { setC((x) => fixChoices(f, x)); }, [f]);
  const set = (patch: Partial<DraftSetupChoices>) => setC((x) => fixChoices(f, { ...x, ...patch }));
  const board = useMemo(() => picksBoard(f, c, assumeMilb), [f, c, assumeMilb]);
  // The facts with the rounds teams hold as set on the page (Rounds Teams Hold).
  const fh = useMemo(() => heldFacts(f, c), [f, c]);
  const summary = setupSummary(f, c, board);
  const auction = c.format === "auction";
  const fixed = c.length === "fixed" || auction;
  const online = c.style !== "offline";
  const warn = keepersUsePicksWarning(f, c);
  const declared = declaredLine(f, c);
  const abbr = useMemo(() => new Map(f.teams.map((t) => [t.id, t.abbrev || t.name])), [f]);
  const byTeam = useMemo(() => new Map(f.teams.map((t) => [t.id, t])), [f]);
  const refused = (e: unknown) => { setRefusal(errMsg(e)); toast({ title: "Could not schedule", description: errMsg(e), variant: "destructive" }); };
  const hold = useGrandPrizeHold(refused);
  const keeperCut = useKeeperCutHold(refused);
  const busy = hold.busy || keeperCut.busy || saving;
  const saveSetup = () => apiRequest("PUT", `/api/hosted/leagues/${leagueId}/draft-setup`, { setup: setupToSave(f, c) });
  const saveOnly = async () => {
    setSaving(true); setRefusal(null);
    try {
      await saveSetup();
      await qc.invalidateQueries({ queryKey: [`/api/hosted/leagues/${leagueId}/draft-setup`] });
      toast({ title: "Setup saved", description: "Schedule the draft from here whenever you are ready." });
    } catch (e) { refused(e); } finally { setSaving(false); }
  };
  const schedule = () => { setRefusal(null); return hold.run((confirm) => keeperCut.run(async (confirmKeeperCut) => {
    await saveSetup();
    const body = setupRequest(f, c, startLocal || null);
    const res = await apiRequest("POST", `/api/hosted/leagues/${leagueId}/drafts`, withKeeperConfirm(confirm ? { ...body, confirmGrandPrize: true } : body, confirmKeeperCut));
    const { draft } = await res.json();
    toast(c.style === "offline"
      ? { title: "Offline draft set up", description: auction ? "No one is notified. Enter the results in the draft room, pick by pick or pasted." : "No clock runs. Start it from the draft room when everyone is there." }
      : { title: "Draft scheduled", description: startLocal ? "Everyone with a seat gets a reminder one hour before it starts." : "The room is open. Start it from the League tab when the league is ready." });
    invalidateLeague(qc, leagueId);
    navigate(`/leagues/draft/${draft.id}`);
  }, { rethrow: true })); };

  const typeChange = (type: DraftSetupChoices["type"]) => set(typePatch(f, type));
  const dates = setupDatesLine(f);
  const no = sectionNumbers(f, c);
  // Sized to fit the main column at 1280 (about 794px inside the card); the phone scrolls it sideways.
  const cols = "grid-cols-[30px_minmax(130px,1fr)_92px_124px_94px_50px_54px_46px_50px]";
  // The board's pick columns: 62px at least, so ten teams fit the card at 1280 (twelve do too, at 784px).
  const boardMin = 40 + board.order.length * 62;
  const boardCols = `40px repeat(${board.order.length}, minmax(0, 1fr))`;

  // Each pick in the holder's soft wash with the green ring on yours, as the league's Draft Picks board draws it
  // (PickChipGrid pickChipStyle); a skipped pick fades and strikes through as a used one does there.
  const colorOf = (id: string) => byTeam.get(id)?.color ?? "#4B5563";
  const myTeam = f.teams.find((t) => t.mine) ?? null;
  const cellView = (x: BoardCell | null, key: number) => {
    const base = "min-h-9 rounded-md px-1 py-[5px] text-center text-[12px] leading-tight";
    if (!x) return <div key={key} className={`${base} border border-dashed border-border text-muted-foreground`}><div className="font-bold">-</div><div className="text-[10px]">full</div></div>;
    const skip = x.status === "skip";
    const sub = skip ? "skip" : x.status === "keeper" ? null : x.original !== x.holder ? `via ${abbr.get(x.original) ?? "?"}` : x.added ? "added" : "own";
    return (
      <div key={key} className={`${base} ${skip ? "opacity-50" : ""}`} style={pickChipStyle(colorOf(x.holder), !!byTeam.get(x.holder)?.mine)} data-testid="setup-pick">
        <div className={`font-extrabold ${skip ? "line-through" : ""}`}>{abbr.get(x.holder) ?? "?"}</div>
        {sub ? <div className="text-[10px] font-semibold opacity-[0.85]">{sub}</div> : <KeeperTag />}
      </div>
    );
  };

  return (
    <div className="text-[13px] leading-[1.4] text-foreground tabular-nums">
      <div className="text-[12px] text-muted-foreground">League › Draft › <span className="font-semibold text-foreground">Draft Setup</span></div>
      <div className="mt-1.5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="m-0 font-display text-[38px] font-normal leading-[.95] text-secondary dark:text-foreground">{f.season} Draft Setup</h1>
          {dates && <div className="mt-1 text-muted-foreground">{dates}</div>}
        </div>
        <div className="flex gap-1.5 rounded-lg bg-muted p-1" role="tablist">
          {([["setup", "Setup"], ["board", "Picks Board"]] as const).map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => setView(k)}
              className={`rounded-md px-3.5 py-[7px] font-semibold ${view === k ? "bg-secondary text-secondary-foreground" : "bg-transparent text-foreground"}`}>{label}</button>
          ))}
        </div>
      </div>

      <div className="mt-[18px] flex flex-wrap items-start gap-5">
        <div className="flex min-w-0 flex-[999_1_640px] flex-col gap-4">
          {view === "setup" && (<>
            <div className={CARD}>
              <div className={TITLE}>1. Who Can Be Drafted</div>
              <div className={SUB}>The pool. Kept players are already on rosters and never in it.</div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{typeCards(f).map((o) => <OptionCard key={o.value} o={o} on={c.type === o.value} onPick={() => typeChange(o.value)} />)}</div>
            </div>

            {no.keepers && (
              <div className={CARD}>
                <div className={TITLE}>{no.keepers}. Keepers and Picks</div>
                <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <div className="flex-[1_1_320px] text-muted-foreground">{keepersLine(f)}</div>
                  <button type="button" onClick={() => goWithin(KEEPER_RULE_HREF)} className="font-semibold text-primary hover:underline">Change in League Settings</button>
                </div>
                {warn && <div className="mt-2.5 rounded-md border border-warning/40 bg-warning/5 px-3 py-2.5">{warn}</div>}
              </div>
            )}

            <div className={CARD}>
              <div className={TITLE}>{no.length}. How Long the Draft Runs</div>
              <div className={SUB}>{lengthLine(fh)}</div>
              {!auction && <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{lengthCards(f, c).map((o) => <OptionCard key={o.value} o={o} on={c.length === o.value} onPick={() => set({ length: o.value })} />)}</div>}
              {fixed && (
                <div className="mt-3.5 flex flex-wrap items-center gap-2.5">
                  <div className={LABEL}>{auction ? "Roster Spots to Fill" : "Rounds"}</div>
                  <button type="button" aria-label="One fewer round" onClick={() => set({ rounds: Math.max(1, c.rounds - 1) })} className="h-9 w-9 rounded-md border border-input bg-background text-[18px]">−</button>
                  <div className="w-10 text-center font-display text-[28px]">{c.rounds}</div>
                  <button type="button" aria-label="One more round" onClick={() => set({ rounds: Math.min(40, c.rounds + 1) })} className="h-9 w-9 rounded-md border border-input bg-background text-[18px]">+</button>
                  {!auction && <div className="flex-[1_1_260px] text-muted-foreground">{roundsNote(fh, c.rounds)}</div>}
                </div>
              )}
              {!auction && (
                <div className="mt-3.5 flex flex-wrap items-center gap-2.5">
                  <div className={LABEL}>Rounds Teams Hold</div>
                  <button type="button" aria-label="One fewer round held" onClick={() => set({ heldRounds: Math.max(0, c.heldRounds - 1) })} className="h-9 w-9 rounded-md border border-input bg-background text-[18px]">−</button>
                  <div className="w-10 text-center font-display text-[28px]">{c.heldRounds}</div>
                  <button type="button" aria-label="One more round held" onClick={() => set({ heldRounds: Math.min(40, c.heldRounds + 1) })} className="h-9 w-9 rounded-md border border-input bg-background text-[18px]">+</button>
                  <div className="flex-[1_1_260px] text-muted-foreground">{heldRoundsNote(f, c.heldRounds)}</div>
                </div>
              )}
              {!auction && f.fullAt > 0 && (
                <div className="mt-3.5 flex flex-col gap-3">
                  <Row label="A Roster Is Full At" top={false}>{fullAtLine(f)}</Row>
                  <Row label="When a Team Is Full">
                    <div className="flex flex-wrap gap-1.5">
                      <Chip on={c.fullTeams === "skip"} onPick={() => set({ fullTeams: "skip" })}>Skip Its Picks</Chip>
                      {fixed && <Chip on={c.fullTeams === "drop"} onPick={() => set({ fullTeams: "drop" })}>Pick Anyway, Then Drop</Chip>}
                    </div>
                  </Row>
                  {c.type !== "supplemental" && <Row label="Passing a Pick" top={false}>{PASSING_LINE}</Row>}
                </div>
              )}
            </div>

            {no.place && (
              <div className={CARD}>
                <div className={TITLE}>{no.place}. Where a Pick Goes</div>
                <div className={SUB}>Each pick lands in a roster spot the moment it is made.</div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{PLACE_CARDS.map((o) => <OptionCard key={o.value} o={o} on={c.place === o.value} onPick={() => set({ place: o.value })} />)}</div>
              </div>
            )}

            <div className={CARD}>
              <div className={TITLE}>{no.format}. Format and Order</div>
              <div className="mt-3 flex flex-col gap-3">
                <Row label="Draft Format">
                  <div className="flex flex-wrap gap-1.5">{FORMAT_CHIPS.map((o) => <Chip key={o.value} on={c.format === o.value} disabled={formatLocked(f, c, o.value)} onPick={() => set({ format: o.value })}>{o.label}</Chip>)}</div>
                </Row>
                {auction && (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <FieldBox label="Auction Budget"><input type="number" min={1} value={c.auction.budget} onChange={(e) => set({ auction: { ...c.auction, budget: Number(e.target.value) } })} className={FIELD_INPUT} /></FieldBox>
                    <FieldBox label="Minimum Bid"><input type="number" min={0} value={c.auction.minBid} onChange={(e) => set({ auction: { ...c.auction, minBid: Number(e.target.value) } })} className={FIELD_INPUT} /></FieldBox>
                    {online && <FieldBox label="Bid Increment"><input type="number" min={1} value={c.auction.increment} onChange={(e) => set({ auction: { ...c.auction, increment: Number(e.target.value) } })} className={FIELD_INPUT} /></FieldBox>}
                    {online && <FieldBox label="Bidding"><select value={c.auction.bidding} onChange={(e) => set({ auction: { ...c.auction, bidding: e.target.value } })} className={FIELD_INPUT}>{AUCTION_BIDDING_CHOICES.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}</select></FieldBox>}
                    {online && <FieldBox label={c.style === "slow" ? "Nomination Clock (Hours)" : "Nomination Clock (Seconds)"}><input type="number" min={1} value={c.auction.nomClock} onChange={(e) => set({ auction: { ...c.auction, nomClock: Number(e.target.value) } })} className={FIELD_INPUT} /></FieldBox>}
                    {online && <FieldBox label={c.style === "slow" ? "Bid Clock (Hours)" : "Bid Clock (Seconds)"}><input type="number" min={1} value={c.auction.bidClock} onChange={(e) => set({ auction: { ...c.auction, bidClock: Number(e.target.value) } })} className={FIELD_INPUT} /></FieldBox>}
                    {online && c.auction.bidding !== "sealed" && <FieldBox label={c.style === "slow" ? "Bid Top-Up (Minutes)" : "Bid Top-Up (Seconds)"}><input type="number" min={1} value={c.auction.topUp} onChange={(e) => set({ auction: { ...c.auction, topUp: Number(e.target.value) } })} className={FIELD_INPUT} /></FieldBox>}
                  </div>
                )}
                {!auction && (
                  <Row label="Draft Order">
                    <div className="flex flex-wrap gap-1.5">{ORDER_CHIPS.map((o) => <Chip key={o.value} on={c.order === o.value} onPick={() => set({ order: o.value })}>{o.label}</Chip>)}</div>
                  </Row>
                )}
                <Row label={auction ? "Nomination Order" : "Order Comes From"}>
                  <div className="flex flex-col gap-1.5">
                    <div className="flex flex-wrap gap-1.5">{orderFromChips(f).map((o) => <Chip key={o.value} on={c.orderFrom === o.value} onPick={() => set({ orderFrom: o.value })}>{o.label}</Chip>)}</div>
                    {orderFromNote(f, c) && <div className="text-[12px] text-muted-foreground">{orderFromNote(f, c)}</div>}
                  </div>
                </Row>
                <div className="text-muted-foreground">{orderLine(f, c)}</div>
              </div>
            </div>

            <div className={CARD}>
              <div className={TITLE}>{no.style}. Online or Offline</div>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">{STYLE_CARDS.map((o) => <OptionCard key={o.value} o={o} on={c.style === o.value} onPick={() => set({ style: o.value })} />)}</div>
              {online && (<>
                <div className="mt-3.5 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <FieldBox label={`Draft Start (${timeZoneLabel(c.timezone)})`}><input type="datetime-local" value={startLocal} onChange={(e) => setStartLocal(e.target.value)} className={FIELD_INPUT} /></FieldBox>
                  {!auction && (c.style === "live"
                    ? <FieldBox label="Pick Clock (Minutes)"><input type="number" min={0.25} step={0.25} value={c.liveClockMinutes} onChange={(e) => set({ liveClockMinutes: Number(e.target.value) })} className={FIELD_INPUT} /></FieldBox>
                    : <FieldBox label="Pick Clock (Hours)"><input type="number" min={1} value={c.slowClockHours} onChange={(e) => set({ slowClockHours: Number(e.target.value) })} className={FIELD_INPUT} /></FieldBox>)}
                  {c.type !== "milb" && <FieldBox label="Rank Players By"><select value={c.board} onChange={(e) => set({ board: e.target.value as PoolBoard })} className={FIELD_INPUT}>{DRAFT_BOARD_CHOICES.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}</select></FieldBox>}
                </div>
                {!startLocal && <div className="mt-2 text-[12px] text-muted-foreground">Leave the start blank to open the room now and start it by hand.</div>}
                <button type="button" onClick={() => setMore(!more)} className="mt-3 text-[13px] font-semibold text-primary hover:underline">{more ? "Hide More Draft Options" : "More Draft Options"}</button>
                {more && (
                  <div className="mt-2 flex flex-col gap-1.5">
                    <FieldBox label="Time Zone"><select value={c.timezone} onChange={(e) => set({ timezone: e.target.value })} className={inputCls}>{TIME_ZONES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></FieldBox>
                    {!auction && <Check label="Clock by Round" on={c.byRound} set={(v) => set({ byRound: v })} hint={c.byRound ? undefined : "Give the early rounds their own clock."} />}
                    {!auction && c.byRound && (
                      <div className="flex flex-wrap items-center gap-2 px-1 text-[12px]">
                        Rounds 1 to <input type="number" min={1} value={c.earlyThrough} onChange={(e) => set({ earlyThrough: Number(e.target.value) })} className="h-8 w-14 rounded-md border border-border bg-background px-2" />
                        get <input type="number" min={1} value={c.earlyClock} onChange={(e) => set({ earlyClock: Number(e.target.value) })} className="h-8 w-16 rounded-md border border-border bg-background px-2" /> {c.style === "slow" ? "hours" : "minutes"} per pick
                      </div>
                    )}
                    {!auction && c.type !== "supplemental" && c.type !== "milb" && <Check label="Skip the Pick When the Clock Expires" on={c.skipOnExpiry} set={(v) => set({ skipOnExpiry: v })} />}
                    {!auction && (
                      <FieldBox label="Auto-Draft After Missed Picks"><select value={c.autopilot} onChange={(e) => set({ autopilot: e.target.value })} className={inputCls}>{autopilotChoices().map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></FieldBox>
                    )}
                    {!auction && c.style === "live" && <Check label="Pick at Once for Managers Not in the Room" on={c.pickForAbsent && !c.skipOnExpiry} disabled={c.skipOnExpiry} set={(v) => set({ pickForAbsent: v })} />}
                    {!auction && fixed && c.type !== "rookie" && c.type !== "supplemental" && c.type !== "milb" && <Check label="Equal Roster Size After the Draft" on={c.equalRosters} set={(v) => set({ equalRosters: v })} />}
                    {c.style === "slow" && <Check label="Pause the Clock Each Day" on={c.pauseOvernight} set={(v) => set({ pauseOvernight: v })} />}
                    {c.style === "slow" && c.pauseOvernight && (
                      <div className="grid grid-cols-2 gap-2">
                        <FieldBox label="Pause From"><input type="time" value={c.pauseFrom} onChange={(e) => set({ pauseFrom: e.target.value })} className={FIELD_INPUT} /></FieldBox>
                        <FieldBox label="Pause To"><input type="time" value={c.pauseTo} onChange={(e) => set({ pauseTo: e.target.value })} className={FIELD_INPUT} /></FieldBox>
                      </div>
                    )}
                    {c.style === "slow" && !auction && (
                      <div><div className="mb-1 font-semibold">Days Off</div><div className="flex flex-wrap gap-1.5">{DAY_SHORT.map((label, i) => { const on = c.daysOff.includes(i); return <Chip key={label} on={on} onPick={() => set({ daysOff: on ? c.daysOff.filter((x) => x !== i) : [...c.daysOff, i].sort() })}>{label}</Chip>; })}</div></div>
                    )}
                  </div>
                )}
              </>)}
              {!online && <div className="mt-3.5 text-foreground">{OFFLINE_LINE}</div>}
              {!online && !auction && (
                <div className="mt-3.5 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <FieldBox label={`Draft Start (${timeZoneLabel(c.timezone)})`}><input type="datetime-local" value={startLocal} onChange={(e) => setStartLocal(e.target.value)} className={FIELD_INPUT} data-testid="input-offline-start" /></FieldBox>
                  <FieldBox label="Time Zone"><select value={c.timezone} onChange={(e) => set({ timezone: e.target.value })} className={inputCls}>{TIME_ZONES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select></FieldBox>
                </div>
              )}
            </div>
          </>)}

          {view === "board" && (<>
            <div className={CARD}>
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <div className={TITLE}>Who Picks, and How Many</div>
                {!auction && <div className="text-muted-foreground">{boardLine(board)}</div>}
              </div>
              {declared ? (
                <div className={SUB}>{declared.before}{" "}
                  <button type="button" aria-label="Fewer kept in MiLB" onClick={() => setAssumeMilb(Math.max(0, assumeMilb - 1))} className="w-[22px] rounded border border-input bg-background">−</button>{" "}
                  <b>{assumeMilb}</b>{" "}
                  <button type="button" aria-label="More kept in MiLB" onClick={() => setAssumeMilb(Math.min(f.minorsSpots, assumeMilb + 1))} className="w-[22px] rounded border border-input bg-background">+</button>{" "}{declared.after}</div>
              ) : <div className={SUB} />}
              <div className="overflow-x-auto">
                <div className="min-w-[700px]">
                  <div className={`grid ${cols} rounded-t-md bg-secondary text-[12px] font-semibold text-secondary-foreground`}>
                    {boardColumns(f, board).map((h) => <div key={h} className="px-1.5 py-2">{h}</div>)}
                  </div>
                  {board.teams.map((t, i) => (
                    <div key={t.team.id} className={`grid ${cols} items-center border-b border-border ${t.team.mine ? "bg-primary/10" : i % 2 ? "bg-card" : "bg-background"}`}>
                      <div className="px-1.5 py-2 font-bold">{t.slot}</div>
                      <div className="px-1.5 py-2"><div className="font-semibold text-primary">{t.team.name}</div>{t.team.manager && <div className="text-[12px] text-muted-foreground">{t.team.manager}</div>}</div>
                      <div className="whitespace-nowrap px-1.5 py-2">{t.team.record ?? "-"}</div>
                      <div className="px-1.5 py-2">{keepersCell(f, c, t.team)}</div>
                      <div className="px-1.5 py-2">{openSpotsCell(f, t)}</div>
                      <div className="px-1.5 py-2">{t.heldMade}{t.heldSkipped ? ` (${t.heldSkipped} skipped)` : ""}</div>
                      <div className="px-1.5 py-2">{t.added || "-"}</div>
                      <div className="px-1.5 py-2 font-bold">{t.made}</div>
                      <div className="px-1.5 py-2">{t.last?.label ?? "-"}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {!auction && (
              <div className={CARD}>
                <div className="flex flex-wrap items-baseline justify-between gap-3">
                  <div className={TITLE}>The Picks Board</div>
                  <div className="flex flex-wrap items-center gap-3 text-[12px] text-muted-foreground">
                    {myTeam && <span className="flex items-center gap-1.5"><span className="rounded px-1 text-[10.5px] font-extrabold" style={pickChipStyle(myTeam.color, true)}>{myTeam.abbrev}</span> Your Pick</span>}
                    {(myTeam ?? f.teams[0]) && <span className="flex items-center gap-1.5"><span className="rounded px-1 text-[10.5px] font-extrabold line-through opacity-50" style={pickChipStyle((myTeam ?? f.teams[0]).color, false)}>{(myTeam ?? f.teams[0]).abbrev}</span> Skipped, Roster Full</span>}
                    <span>"via" = traded pick, from that team</span>
                  </div>
                </div>
                <div className={SUB}>{boardNote(board, c)}</div>
                <div className="overflow-x-auto">
                  <div className="flex flex-col gap-[5px] p-1" style={{ minWidth: boardMin }}>
                    <div className="grid gap-[5px] text-[11px] font-semibold text-muted-foreground" style={{ gridTemplateColumns: boardCols }}>
                      <div>Round</div>{board.order.map((_, i) => <div key={i} className="text-center">Pick {i + 1}</div>)}
                    </div>
                    {board.rows.map((row, r) => (
                      <div key={r} className="grid gap-[5px]" style={{ gridTemplateColumns: boardCols }}>
                        <div className={`pt-[9px] font-bold ${r + 1 > board.held && board.held > 0 ? "text-muted-foreground" : "text-foreground"}`}>R{r + 1}</div>
                        {row.map((x, k) => cellView(x, k))}
                      </div>
                    ))}
                  </div>
                </div>
                <PickTeamKey teams={f.teams} color={colorOf} abbr={(id) => abbr.get(id) ?? "?"} name={(id) => byTeam.get(id)?.name ?? "A team"} myId={myTeam?.id ?? null} />
              </div>
            )}
          </>)}
        </div>

        <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-4">
          <div className="overflow-hidden rounded-lg border border-border bg-background">
            <div className="bg-secondary px-4 py-3 text-secondary-foreground"><div className="font-display text-[22px] leading-none">This Draft</div><div className="mt-0.5 text-[12px] text-[#C9D3E0]">{setupDraftName(c)}</div></div>
            <div className="px-4 pb-3 pt-1.5">
              {summary.map((s) => <div key={s.k} className="flex justify-between gap-3 border-b border-border py-[7px]"><span className="text-muted-foreground">{s.k}</span><span className="text-right font-semibold">{s.v}</span></div>)}
            </div>
            <div className="flex flex-col gap-2 px-4 pb-4">
              <button type="button" onClick={() => { void schedule(); }} disabled={busy} className="rounded-md bg-primary p-2.5 font-bold text-primary-foreground disabled:opacity-60">{setupCta(c)}</button>
              <button type="button" onClick={() => { void saveOnly(); }} disabled={busy} className="rounded-md border border-input bg-background p-[9px] font-semibold text-foreground disabled:opacity-60">Save Setup, Schedule Later</button>
              {refusal && <div className="text-[12px] font-semibold text-destructive" role="alert">Not scheduled: {refusal}</div>}
            </div>
          </div>
          <div className="rounded-lg border border-border bg-background px-4 py-3.5">
            <div className="font-display text-[18px] leading-none">How This Reads to Managers</div>
            <div className="mt-2 text-foreground">{plainRule(f, c)}</div>
          </div>
        </div>
      </div>
      {hold.dialog}
      {keeperCut.dialog}
    </div>
  );
}
