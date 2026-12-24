/**
 * The Propose Trade builder. Two to four
 * teams. Desktop: three columns under a navy bar. Before a partner is picked they are your
 * roster, "Pick a Team to Trade With" and the other teams; after, your roster, theirs and The Deal: a card per team of
 * what it gets, the checks (blockers in red with the fix, warnings in amber, the cap room and roster counts in green)
 * and the note, with Cancel and Send along the foot.
 * Phone: one roster at a time under a My Roster / partner segment, and the deal in a tray docked at the bottom that
 * opens the full deal as a sheet. There is no second Review step: its checks live in the rail and the tray, and Send
 * stays off while a blocker stands ("Fix 1 Problem to Send").
 *
 * Facts, not verdicts: players, salary, contract years, stats, roster counts, cap room and the rule
 * blockers. No ranks, dollar values, meters or category lines; one link opens the deal in the Trade Calculator.
 * The same component proposes, counters, and lets the commissioner propose for other teams or edit an offer under
 * review (2.4).
 */
import { useMemo, useState, type CSSProperties } from "react";
import { keepPreviousData, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { TeamBadge } from "@/components/ui/team-badge";
import { SalaryBox } from "@/components/ui/salary-box";
import { HAS_TRADE_CALCULATOR } from "@/lib/sitePages";
import { amountAssetText, moneyAssetWord, tradeablePicks, type TradeMessage } from "@shared/hosted/trades";
import { NO_MANAGER_TAG, teamsWithNoManager } from "@shared/hosted/tradeNotices";
import { teamLockOf, teamMoveOff } from "@shared/hosted/leagueGuards";
import { heldPickDetail, tradePickTitle } from "@shared/hosted/pickLabel";
import { CONDITION_OPTIONS, CONDITION_ROUNDS, describeCondition, newPickCondition } from "@shared/hosted/pickConditions";
import { tradeOfferOf } from "@shared/hosted/tradeOffer";
import { fmtMoney as moneyText } from "@shared/hosted/money";
import { tradePageFor } from "@shared/tradePage";
import { scoringContext } from "@shared/hosted/scoringFormats";
import { Avatar, BigButton, SmallButton, fmtMoney, fmtStat, posList, HIT } from "./AppShell";
import { teamInitials, useWideScreen } from "./TradeDeal";
import { Sheet, Select, PickList, inputCls, errMsg, when } from "./Sheet";
import { PlayerName } from "./PlayerCard";
import { invalidateLeague } from "./leagueKeys";
import { staleOffer } from "./tradeCopy";
import { FrameBand } from "./leagueFrame";
import { evenStatWidth } from "./leagueStats";
import { textMeasurer } from "@/lib/textWidth";
import { catLabel, orderCats } from "./rosterRow";
import { HEAD_BTN, NavyDialog, SELECT_CLS } from "./tradeDesk";
import { HIT_COLS, PIT_COLS, MINORS_COLS, lineCells } from "./tradeRows";
import { builderChecks, problemCount, problemsLabel, salaryNumber, sendButtonLabel, type BuilderCheck } from "./tradeBuilderChecks";
import type { PanelCtx } from "./TradesPanel";

export interface PickCond { kind: "finish" | "protect" | "usage"; place?: number; toRound?: number; top?: number; playerId?: string; games?: number; innings?: number; franchiseId?: string }
export interface TableAsset { kind: "player" | "pick" | "faab" | "cap_space" | "cash" | "drop" | "swap" | "adds"; from: string; to: string; playerId?: string; pickId?: string; otherPickId?: string; condition?: PickCond | null; amount?: number; season?: number; retainPct?: number; retainSeasons?: number }
export interface TradeInit { counterOf: string | null; editOf?: string | null; teams: string[]; assets: TableAsset[]; commissioner?: boolean; note?: string;
  /** The offer's notes when countering: what the other team said, shown above the deal ("Harbor Hawks said"). */
  thread?: TradeMessage[] }

const MAX_TEAMS = 4;
/** The desktop's third column: the teams to pick from, then the deal. */
const RAIL = 268;
type Tab = "H" | "P" | "M" | "K";
const TABS: [Tab, string][] = [["H", "Hitters"], ["P", "Pitchers"], ["M", "Minors"], ["K", "Picks"]];
interface Sort { col: string; desc: boolean }
/** Phone inputs are 16px so iOS never zooms in on a tap (Should Fix 17); desktop keeps the board's sizes. */
const PHONE_TEXT = "!text-[16px] sm:!text-[13px]";

/** The board's check box: 18px, a 1.5px edge, green with a white tick when on. */
function Box({ on }: { on: boolean }) {
  return (
    <span aria-hidden className={`inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[4px] border-[1.5px] align-middle ${on ? "border-primary bg-primary" : "border-input bg-background"}`}>
      {on && <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12l5 5L20 7" /></svg>}
    </span>
  );
}

/** The check's mark: a red cross, an amber bang or a green tick. */
function CheckMark({ tone }: { tone: BuilderCheck["tone"] }) {
  if (tone === "block") return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden className="mt-px text-[#b00f0f] dark:text-red-400"><path d="M6 6l12 12M18 6L6 18" /></svg>;
  if (tone === "warn") return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden className="mt-px text-[#9a5300] dark:text-amber-400"><path d="M12 7v6M12 17h.01" /></svg>;
  return <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="mt-px text-primary"><path d="M5 12l5 5L20 7" /></svg>;
}
const CHECK_TONE: Record<BuilderCheck["tone"], string> = {
  block: "rounded-md bg-destructive/[.07] px-2.5 py-2 text-[#8f0c0c] dark:text-red-300",
  warn: "rounded-md bg-warning/10 px-2.5 py-2 text-[#7a4300] dark:text-amber-300",
  ok: "",
};

export function TradeTable({ ctx, init, picks, onClose }: { ctx: PanelCtx; init: TradeInit; picks: any[]; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  // Two roster tables and the rail need about 1100px; narrower screens get the phone layout.
  const wide = useWideScreen("(min-width: 1100px)");
  const me = ctx.myFranchiseId;
  const commissioner = !!init.commissioner;
  const [teams, setTeams] = useState<string[]>(init.teams.length ? init.teams : commissioner ? ["", ""] : [me ?? "", ""]);
  const [assets, setAssets] = useState<TableAsset[]>(init.assets);
  const [note, setNote] = useState(init.note ?? "");
  const [partner, setPartner] = useState<string>(init.teams[1] ?? "");
  const [phoneTeam, setPhoneTeam] = useState<string>(init.teams[1] || init.teams[0] || "");
  const [tabs, setTabs] = useState<Record<string, Tab>>({});
  const [sorts, setSorts] = useState<Record<string, Sort | undefined>>({});
  const [dollarsFor, setDollarsFor] = useState<string | null>(null);
  const [addsFor, setAddsFor] = useState<string | null>(null);
  const [swapFor, setSwapFor] = useState<string | null>(null);
  const [condFor, setCondFor] = useState<number | null>(null);
  const [cond, setCond] = useState<PickCond>({ kind: "finish", place: 1, toRound: 1 });
  // "Send Anyway": the deal (its key) the manager was asked about when one side gets or sends nothing.
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Phone: the full deal open as a sheet over the rosters (tap the tray).
  const [dealOpen, setDealOpen] = useState(false);
  const holds = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/trades/holds`], staleTime: 60_000 });
  const faab = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/faab`], staleTime: 60_000 });
  // The trades list's window (the same read the list makes): trading closed is a blocker, or the commissioner's warning.
  const tradesList = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/trades`], staleTime: 60_000 });
  const named = teams.filter(Boolean);
  const rosterQs = useQueries({ queries: named.map((t) => ({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/trade-roster?franchiseId=${t}`], staleTime: 60_000 })) });
  const rosters: Record<string, { season: number; players: any[]; hitCats?: string[]; pitCats?: string[]; costHead?: string | null } | undefined> = {};
  named.forEach((t, i) => { rosters[t] = rosterQs[i]?.data as any; });
  const rosterLoading = (t: string) => !!rosterQs[named.indexOf(t)]?.isLoading;
  const season = Object.values(rosters).find((r) => r?.season)?.season ?? null;
  const leagueCats = Object.values(rosters).find((r: any) => r?.hitCats?.length || r?.pitCats?.length) as any;
  // The desktop's columns run in the one order every table uses.
  const hitCats: string[] = wide ? orderCats(leagueCats?.hitCats ?? [], "H") : leagueCats?.hitCats ?? [];
  const pitCats: string[] = wide ? orderCats(leagueCats?.pitCats ?? [], "P") : leagueCats?.pitCats ?? [];
  // Innings lead the pitchers where the league does not score them and there is room.
  const roomy = useWideScreen("(min-width: 1440px)");
  const armCats = roomy && pitCats.length && !pitCats.includes("IP") ? ["IP", ...pitCats] : pitCats;
  const colsFor = (tab: Tab) => (tab === "H" ? (hitCats.length ? hitCats : HIT_COLS) : tab === "P" ? (armCats.length ? armCats : PIT_COLS) : tab === "M" ? MINORS_COLS : []);
  const cellsFor = (p: any, tab: Tab): string[] => {
    if (tab === "M") return [p.age != null ? String(p.age) : "-", p.eta ? String(p.eta) : "-"];
    const cats = p.pitcher ? armCats : hitCats;
    return cats.length && p.stats ? cats.map((c) => fmtStat(c, p.stats[c] ?? p.line?.[c])) : lineCells(p);
  };
  /** A column's raw number for the sort. */
  const sortValue = (p: any, col: string): number => {
    const v = col === "salary" ? salaryNumber(p.cost) : col === "Age" ? p.age : col === "ETA" ? Number(p.eta) : (hitCats.length || pitCats.length) && p.stats ? p.stats[col] ?? p.line?.[col] : p.line?.[col];
    return v == null || !Number.isFinite(Number(v)) ? Number.NEGATIVE_INFINITY : Number(v);
  };

  const fname = (id: string) => ctx.franchises.find((f) => f.id === id)?.name ?? "Pick a Team";
  const isMe = (id: string) => !commissioner && !!me && id === me;
  const left = teams[0] ?? "";
  const partners = teams.slice(1);
  const activePartner = partners.includes(partner) ? partner : partners[0] ?? "";
  const multi = teams.length > 2;
  // What this league can trade (shared/hosted/tradeOffer.ts, the app's builder reads the same): FAAB where waivers
  // run on FAAB bids, cap space where the team cap allows it, the condition kinds, and the picks inside its horizon.
  const pickLeague = { kind: ctx.kind, leagueType: ctx.leagueType, settings: ctx.settings };
  const sctx = useMemo(() => scoringContext(ctx.settings ?? {}), [ctx.settings]);
  const offer = tradeOfferOf(pickLeague, Number(ctx.seasonYear));
  const addsLeft = useQuery<{ teams: { franchiseId: string; thisSeason: number | null; nextSeason: number | null }[] }>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/adds-left`], staleTime: 60_000, enabled: offer.adds });
  const faabOn = offer.faab;
  const nextFaabOn = offer.nextSeasonFaab;
  const capOn = offer.capSpace;
  const capSeasons = offer.capSpaceSeasons;
  const loans = offer.capLoans;
  const allowedConds = offer.conditions;
  const offeredPicks = tradeablePicks(pickLeague, Number(ctx.seasonYear), picks);

  // Check the deal a beat after any change (plan 1.4, 3.4): roster counts after, drops still needed, cap room and the
  // rules it breaks. The last answer stays on screen while the next one loads, and Send waits for the deal on screen.
  const key = JSON.stringify([assets, named]);
  const checkable = named.length >= 2 && assets.length > 0;
  const previewQ = useQuery<any>({
    queryKey: [`trade-preview:${ctx.leagueId}:${key}`],
    enabled: checkable,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      // A change inside 400ms cancels this one before it asks (React Query aborts a query nobody watches).
      await new Promise((r) => setTimeout(r, 400));
      if (signal.aborted) throw new Error("superseded");
      try { return await (await apiRequest("POST", `/api/hosted/leagues/${ctx.leagueId}/trades/preview`, { assets, asCommissioner: commissioner })).json(); }
      catch { return null; }
    },
  });
  const shownPreview = checkable ? previewQ.data ?? null : null;
  const priced = checkable && previewQ.isFetched && !previewQ.isPlaceholderData && !previewQ.isFetching;
  const confirmThrowIn = confirmKey === key;
  const capBeforeQ = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/cap-sheet?season=${ctx.seasonYear}`], enabled: (shownPreview?.after ?? []).length > 0, staleTime: 60_000 });

  // ── Teams ──
  const setTeam = (i: number, id: string) => {
    const before = teams[i];
    const next = [...teams]; next[i] = id; setTeams(next);
    // A new team means a new roster: what the old team sent leaves the deal, and what went to it goes to the new team.
    // A staged row (checked before any partner was picked) has no team yet and goes to the new one.
    setAssets((as) => as.filter((a) => a.from !== before || !before).map((a) => (a.to === before && a.from !== id ? { ...a, to: id } : a)).filter((a) => a.from !== a.to || a.kind === "drop"));
    if (i > 0) setPartner(id);
    if (id) setPhoneTeam(id);
  };
  const addTeam = (id: string) => { if (teams.length < MAX_TEAMS && id && !teams.includes(id)) { setTeams([...teams, id]); setPartner(id); setPhoneTeam(id); } };
  const removeTeam = (id: string) => {
    if (teams.length <= 2) return;
    const nt = teams.filter((t) => t !== id);
    setTeams(nt);
    setAssets((as) => as.filter((a) => a.from !== id && a.to !== id));
    if (partner === id) setPartner(nt[1] ?? "");
    if (phoneTeam === id) setPhoneTeam(nt[1] ?? nt[0] ?? "");
  };
  const otherTeams = (team: string) => named.filter((t) => t !== team);
  // A checked row goes to the first team from your side, or to you from a partner's.
  const defaultTo = (team: string) => (team === left ? activePartner || otherTeams(team)[0] || "" : left || otherTeams(team)[0] || "");

  // ── Assets ──
  const addAsset = (a: TableAsset) => setAssets((as) => [...as, a]);
  const removeAsset = (i: number) => { setAssets((as) => as.filter((_, j) => j !== i)); setCondFor(null); };
  const retarget = (i: number, to: string) => setAssets((as) => as.map((a, j) => (j === i ? { ...a, to } : a)));
  const setCondition = (i: number, condition: PickCond | null) => setAssets((as) => as.map((a, j) => (j === i ? { ...a, condition } : a)));
  const indexOfPlayer = (team: string, playerId: string) => assets.findIndex((a) => a.kind === "player" && a.from === team && a.playerId === playerId);
  const indexOfPick = (team: string, pickId: string) => assets.findIndex((a) => a.kind === "pick" && a.from === team && a.pickId === pickId);
  const togglePlayer = (team: string, playerId: string) => {
    const i = indexOfPlayer(team, playerId);
    if (i >= 0) removeAsset(i); else if (team === left || otherTeams(team).length) addAsset({ kind: "player", playerId, from: team, to: defaultTo(team) });
  };
  const togglePick = (team: string, pickId: string) => {
    const i = indexOfPick(team, pickId);
    if (i >= 0) removeAsset(i); else if (team === left || otherTeams(team).length) addAsset({ kind: "pick", pickId, from: team, to: defaultTo(team) });
  };

  // ── Lookups ──
  const rowOf = (playerId: string | undefined): any => { for (const t of named) { const p = rosters[t]?.players.find((x) => x.playerId === playerId); if (p) return p; } return null; };
  const pickOf = (id: string | undefined) => picks.find((x) => x.id === id);
  const pickLabel = (id: string | undefined) => pickOf(id)?.label ?? "a pick";
  const nameOf = (id: string | undefined) => rowOf(id)?.name ?? id ?? "";
  const heldBy = (kind: "players" | "picks", id: string) => {
    const hs: any[] = (holds.data?.[kind]?.[id] ?? []).filter((h: any) => h.tradeId !== init.counterOf && h.tradeId !== init.editOf);
    if (!hs.length) return "";
    return `In an offer with ${Array.from(new Set(hs.flatMap((h: any) => h.teams as string[]))).map(fname).join(", ")}`;
  };
  const faabOf = (team: string, next: boolean) => { const f = (faab.data?.teams ?? []).find((t: any) => t.franchiseId === team); return f ? (next ? f.nextSeason : f.thisSeason) : null; };
  const assetLabel = (a: TableAsset) => a.kind === "player" ? nameOf(a.playerId) : a.kind === "drop" ? `Drops ${nameOf(a.playerId)}` : a.kind === "swap" ? `Swap Rights: ${pickLabel(a.pickId)} for ${pickLabel(a.otherPickId)}` : a.kind === "pick" ? `${pickLabel(a.pickId)} Pick` : `${a.kind === "adds" ? amountAssetText(a) : `${fmtMoney(a.amount ?? 0)} ${a.kind === "cap_space" && loans && (!a.season || a.season === ctx.seasonYear) ? "cap loan" : moneyAssetWord(a.kind)}`}${a.season && a.season !== ctx.seasonYear ? ` ${a.season}` : ""}`;
  const rosterAfter = (t: string) => (shownPreview?.rosters ?? []).find((r: any) => r.franchiseId === t);
  const gets = (t: string) => assets.map((a, i) => ({ a, i })).filter(({ a }) => a.to === t && a.kind !== "drop");
  const sends = (t: string) => assets.filter((a) => a.from === t && a.kind !== "drop");
  const dropsOf = (t: string) => assets.map((a, i) => ({ a, i })).filter(({ a }) => a.kind === "drop" && a.from === t);
  const receivesNothing = named.filter((t) => !assets.some((a) => a.to === t && a.kind !== "drop"));
  const givesNothing = named.filter((t) => !assets.some((a) => a.from === t && a.kind !== "drop"));
  const ready = named.length >= 2 && assets.length > 0 && assets.every((a) => !!a.to);
  // TRADE-10: a locked or cut team is no partner for a manager's offer; the commissioner's For Other Teams still lists it.
  const freeTeams = (keep: string) => ctx.franchises.filter((f) => (!teams.includes(f.id) || f.id === keep) && (commissioner || f.id === keep || (!teamLockOf(ctx.settings, f.id) && !teamMoveOff(ctx.settings, f.id, ["trades"]))));
  // A team nobody manages yet (an imported league's unclaimed teams): tagged in the lists, with a warning in the checks.
  const noManager = new Set(teamsWithNoManager(ctx.franchises.map((f) => f.id), ctx.owners));
  const teamOption = (f: { id: string; name: string }) => <option key={f.id} value={f.id}>{f.name}{noManager.has(f.id) ? ` (${NO_MANAGER_TAG})` : ""}</option>;
  // TRADE-2: the commissioner proposing between other teams while trading is closed is told, not stopped.
  const forOthers = commissioner && !(me && named.includes(me));

  // ── The checks (tradeBuilderChecks.ts) ──
  const checks = ready || named.length >= 2 ? builderChecks({
    preview: shownPreview, teams: named, me: isMe(me ?? "") ? me : null, fname, season: ctx.seasonYear, settings: ctx.settings,
    window: tradesList.data?.window ?? null, forOthers, editing: !!init.editOf, noManager, hasAssets: assets.length > 0,
    receivesNothing, givesNothing,
    capBefore: (id) => { const s = (capBeforeQ.data?.sheets ?? []).find((x: any) => x.franchiseId === id); return s ? Number(s.room) : null; },
  }) : [];
  const problems = problemCount(checks);
  const checking = ready && !priced;
  const sendLabel = named.length < 2 ? "Pick a Team First" : sendButtonLabel({ problems, busy, confirm: confirmThrowIn, counter: !!init.counterOf, edit: !!init.editOf, teamsToAsk: named.length - 1 });
  const sendOff = busy || !ready || problems > 0 || checking;

  const submit = async () => {
    if (sendOff) return;
    if ((receivesNothing.length || givesNothing.length) && !confirmThrowIn) { setConfirmKey(key); return; }
    setBusy(true);
    try {
      if (init.counterOf) await apiRequest("POST", `/api/hosted/trades/${init.counterOf}/counter`, { assets, note });
      else if (init.editOf) await apiRequest("PATCH", `/api/hosted/trades/${init.editOf}`, { assets, note });
      else {
        // TRADE-2: an offer between other teams while trading is closed goes out with the server's warning. A
        // commissioner's offer belongs to the left-hand team (forFranchiseId, the engine slice's Must Fix 5).
        const sent = await (await apiRequest("POST", `/api/hosted/leagues/${ctx.leagueId}/trades`, { assets, note, asCommissioner: commissioner, ...(commissioner && left ? { forFranchiseId: left } : {}) })).json().catch(() => null);
        if (sent?.warning) { toast({ title: "Offer Sent", description: sent.warning }); invalidateLeague(qc, ctx.leagueId); onClose(); return; }
      }
      toast({ title: init.counterOf ? "Counter Sent" : init.editOf ? "Offer Updated" : "Offer Sent" });
      invalidateLeague(qc, ctx.leagueId);
      onClose();
    } catch (e) {
      toast({ title: init.editOf ? "Could Not Update" : "Could Not Send", description: errMsg(e), variant: "destructive" });
      if (staleOffer(e)) { invalidateLeague(qc, ctx.leagueId); onClose(); }
    }
    finally { setBusy(false); }
  };

  const title = init.counterOf ? "Counter Offer" : init.editOf ? "Edit the Offer" : wide ? "Propose a Trade" : "Propose Trade";

  // ── Pieces (render helpers, called as functions so nothing remounts) ──
  const flogo = (id: string) => ctx.franchises.find((f) => f.id === id)?.logoUrl ?? null;
  const avatar = (t: string, size = 36) => <Avatar text={teamInitials(fname(t))} src={flogo(t)} size={size} teamId={t} />;

  /** A team picker that looks like a button: the native list opens over it (no 16px zoom: the list's text is 16px). */
  const teamPick = (value: string, onPick: (v: string) => void, options: { id: string; name: string }[], label: string) => (
    <label className="relative flex min-h-[40px] flex-1 items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 text-[14px] font-semibold">
      <span className="flex items-center gap-2">
        {value ? avatar(value, 24) : null}
        <span className="font-semibold">{value ? fname(value) : "Pick a Team"}</span>
      </span>
      <span aria-hidden>▾</span>
      <select value={value} onChange={(e) => onPick(e.target.value)} aria-label={label} className="absolute inset-0 h-full w-full cursor-pointer text-[16px] opacity-0">
        <option value="">Pick a Team</option>
        {options.map(teamOption)}
      </select>
    </label>
  );
  const canAddTeam = teams.length < MAX_TEAMS && !init.editOf && named.length >= 2;
  const addTeamBtn = () => canAddTeam ? (
    <label className="relative inline-flex h-9 shrink-0 items-center rounded-[9px] border border-border bg-background px-3 text-[13px]">
      {teams.length === 2 ? "+ Add a Third Team" : "+ Add a Fourth Team"}
      <select value="" onChange={(e) => addTeam(e.target.value)} aria-label="Add a team to the trade" className="absolute inset-0 h-full w-full cursor-pointer text-[16px] opacity-0">
        <option value="">Add a Team</option>
        {freeTeams("").map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
      </select>
    </label>
  ) : null;
  // Desktop: the bar's right side. With, and more teams once there is one.
  const headSelect = (value: string, onPick: (v: string) => void, options: { id: string; name: string }[], label: string) => (
    <select value={value} onChange={(e) => onPick(e.target.value)} aria-label={label} className={SELECT_CLS}><option value="">Pick a Team</option>{options.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
  );
  const barTools = () => (
    <>
      {commissioner && <>{headSelect(left, (v) => setTeam(0, v), freeTeams(left), "First team")}<span className="text-[13px] text-muted-foreground">and</span></>}
      {!commissioner && <span className="text-[13px] text-muted-foreground">With</span>}
      {!multi && headSelect(teams[1] ?? "", (v) => setTeam(1, v), freeTeams(teams[1] ?? "").filter((f) => f.id !== left), "Trade with")}
      {multi && partners.map((t, i) => (t ? (
        <span key={t} className="inline-flex items-center gap-1 text-[13px] font-semibold">{fname(t)}{!init.editOf && <button type="button" className={`${HIT} flex h-7 w-6 items-center justify-center rounded text-muted-foreground hover:text-white`} aria-label={`Take ${fname(t)} out of the trade`} onClick={() => removeTeam(t)}>✕</button>}</span>
      ) : <span key={`empty-${i}`}>{headSelect("", (v) => setTeam(i + 1, v), freeTeams(""), "Trade with")}</span>))}
      {canAddTeam && (
        <label className={`${HEAD_BTN} relative`}>
          {teams.length === 2 ? "+ Add a Third Team" : "+ Add a Fourth Team"}
          <select value="" onChange={(e) => addTeam(e.target.value)} aria-label="Add a team to the trade" className="absolute inset-0 h-full w-full cursor-pointer text-[13px] text-foreground opacity-0"><option value="">Add a Team</option>{freeTeams("").map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
        </label>
      )}
    </>
  );

  const tabOf = (t: string): Tab => tabs[t] ?? "H";
  const tabRows = (t: string, tab: Tab) => {
    const ps = rosters[t]?.players ?? [];
    const sort = sorts[t];
    const byName = (a: any, b: any) => String(a.name).localeCompare(String(b.name));
    // The roster's own order unless a column is sorted (the server sends it best first).
    const order = (list: any[]) => (sort ? [...list].sort((a, b) => (sort.desc ? sortValue(b, sort.col) - sortValue(a, sort.col) : sortValue(a, sort.col) - sortValue(b, sort.col)) || byName(a, b)) : list);
    if (tab === "H") return order(ps.filter((p) => !p.minors && !p.pitcher));
    if (tab === "P") return order(ps.filter((p) => !p.minors && p.pitcher));
    if (tab === "M") return order(ps.filter((p) => p.minors));
    return [];
  };
  const teamPicks = (t: string) => offeredPicks.filter((x) => x.currentFranchiseId === t && !x.used);
  const tabCount = (t: string, tab: Tab) => (tab === "K" ? teamPicks(t).length : tabRows(t, tab).length);
  const salaried = (t: string) => (rosters[t]?.players ?? []).some((p) => p.cost?.kind === "salary");
  const sortBy = (t: string, col: string) => setSorts((s) => ({ ...s, [t]: s[t]?.col === col ? { col, desc: !s[t]!.desc } : { col, desc: true } }));
  // "Show Players That Fix It": that team's hitters, most salary first, in view.
  const showFix = (t: string) => {
    setTabs((s) => ({ ...s, [t]: "H" }));
    setSorts((s) => ({ ...s, [t]: { col: "salary", desc: true } }));
    if (t !== left && partners.includes(t)) setPartner(t);
    setPhoneTeam(t);
    setDealOpen(false);
  };

  const destSelect = (i: number, team: string, name: string) => (
    <select value={assets[i]?.to ?? ""} onChange={(e) => retarget(i, e.target.value)} onClick={(e) => e.stopPropagation()} aria-label={`Send ${name} to`} className="h-7 w-full rounded-md border border-primary bg-background px-1.5 !text-[16px] font-semibold text-primary sm:!text-[12px]">
      {otherTeams(team).map((x) => <option key={x} value={x}>→ {isMe(x) ? "You" : fname(x)}</option>)}
    </select>
  );

  const paneTools = (t: string, tab: Tab, phone = false) => {
    const cls = (on: boolean) => phone
      ? `${HIT} shrink-0 whitespace-nowrap text-[12.5px] font-bold ${on ? "text-foreground underline" : "text-primary"}`
      : `inline-flex h-7 shrink-0 items-center rounded-md border px-2.5 text-[12px] font-bold ${on ? "border-secondary bg-secondary text-secondary-foreground" : "border-border bg-background"}`;
    return (
      <>
        {tab === "K" && allowedConds.includes("swap") && teamPicks(t).length > 0 && named.length >= 2 && <button type="button" data-no-touch-target onClick={() => setSwapFor(swapFor === t ? null : t)} className={cls(swapFor === t)}>+ Swap Rights</button>}
        {named.length >= 2 && (faabOn || capOn) && <button type="button" data-no-touch-target onClick={() => setDollarsFor(dollarsFor === t ? null : t)} className={cls(dollarsFor === t)}>{faabOn ? "+ FAAB" : "+ Cap Space"}</button>}
        {named.length >= 2 && offer.adds && <button type="button" data-no-touch-target onClick={() => setAddsFor(addsFor === t ? null : t)} className={cls(addsFor === t)}>+ Adds</button>}
      </>
    );
  };

  const swapPanel = (team: string) => (
    <div className="border-b border-border bg-muted/30 p-3">
      <PickList label={`${fname(team)} Gives Swap Rights On`} items={teamPicks(team).flatMap((mine) => offeredPicks.filter((theirs) => theirs.season === mine.season && theirs.round === mine.round && !theirs.used && theirs.currentFranchiseId !== team && named.includes(theirs.currentFranchiseId)).map((theirs) => ({ id: `${mine.id}:${theirs.id}`, label: `${mine.label} for ${fname(theirs.currentFranchiseId)}'s ${theirs.label}`, sub: `${fname(theirs.currentFranchiseId)} may take the better slot` })))} selected={new Set()} onToggle={(id) => { const [mine, theirs] = id.split(":"); const other = picks.find((x) => x.id === theirs); if (other) { addAsset({ kind: "swap", pickId: mine, otherPickId: theirs, from: team, to: other.currentFranchiseId }); setSwapFor(null); } }} empty="No matching pick on the other side" />
    </div>
  );

  const dollarsPanel = (team: string) => <DollarsForm key={team} team={team} fname={fname} faabOn={faabOn} nextFaabOn={nextFaabOn} capOn={capOn} capSeasons={capSeasons} loans={loans} seasonYear={ctx.seasonYear} faabOf={faabOf} onAdd={(a) => { addAsset({ ...a, from: team, to: defaultTo(team) }); setDollarsFor(null); }} />;

  const addsPanel = (team: string) => <AddsForm key={team} team={team} fname={fname} seasonYear={ctx.seasonYear} left={addsLeft.data?.teams.find((t) => t.franchiseId === team) ?? null} onAdd={(a) => { addAsset({ ...a, from: team, to: defaultTo(team) }); setAddsFor(null); }} />;

  const pickDetail = (x: any) => heldPickDetail(x, fname);

  /** The house player line: green name, club badge, position, salary chip, years (and IL, an offer it is already in). */
  const playerSub = (p: any, opts: { years?: boolean; held?: boolean } = {}) => {
    const held = opts.held ? heldBy("players", p.playerId) : "";
    return (
      <>
        {p.team && <TeamBadge team={p.team} />}
        <span>{posList(p.positions).join(", ")}</span>
        {p.cost?.kind === "salary" ? wide ? <span>{p.cost.cell}</span> : <SalaryBox amount={p.cost.cell} className="!h-4 !rounded-[4px]" /> : p.cost ? <span>{p.cost.label}</span> : null}
        {opts.years !== false && p.cost?.years && <span>{p.cost.years}</span>}
        {String(p.slot).toLowerCase() === "il" && <span className={wide ? "font-semibold text-destructive" : "rounded bg-destructive px-1 text-[10px] font-bold leading-4 text-white"}>IL</span>}
        {held && <span className="text-amber-700 dark:text-amber-400">{held}</span>}
      </>
    );
  };

  // ── Desktop: one team's roster as the board's table ──
  const headLabel = (t: string, isLeft: boolean) => (isMe(t) ? "Check What You Send" : !commissioner && !isLeft ? "Check What You Want" : "Check What They Send");
  const subLine = (t: string, isLeft: boolean) => {
    const r = rosterAfter(t);
    const who = isMe(t) ? "You" : ctx.franchises.find((f) => f.id === t)?.manager ?? null;
    const counts = r ? `${r.active} of ${r.max} active, ${r.after} after${isLeft ? " the trade" : ""}` : null;
    return [who, counts].filter(Boolean).join(" · ");
  };
  const pane = (t: string, isLeft: boolean) => {
    const tab = tabOf(t);
    const rows = tabRows(t, tab);
    const statCols = colsFor(tab);
    const sort = sorts[t];
    const heads = statCols.map((c) => (tab === "M" ? c : catLabel(c, sctx)));
    const statW = evenStatWidth(heads, rows.map((p) => cellsFor(p, tab)), { px: 12, headPx: 11, pad: 5, min: tab === "M" ? 64 : 30 });
    // The names take what they need and the stats share the rest evenly.
    const m = textMeasurer();
    const nameW = tab === "M" ? undefined : Math.max(150, Math.ceil(Math.max(0, ...rows.map((p) => m(p.name, "600", 12.5)))) + 46);
    const th = "h-[30px] whitespace-nowrap border-b border-border bg-muted px-[3px] text-right text-[11px] font-semibold text-muted-foreground";
    const td = "h-[44px] whitespace-nowrap border-b border-border/60 px-[3px] text-right";
    return (
      <section className={`flex min-h-0 min-w-0 flex-col ${isLeft ? "border-r border-border" : ""}`}>
        {!isLeft && multi && (
          <div className="flex flex-wrap items-center gap-1.5 px-[14px] pt-3">
            {partners.filter(Boolean).map((p) => (
              <button key={p} type="button" onClick={() => setPartner(p)} className={`${HIT} inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[12px] font-semibold ${p === t ? "border-secondary bg-secondary text-secondary-foreground" : "border-border bg-background text-muted-foreground"}`}>
                {fname(p)}{sends(p).length > 0 && <span>({sends(p).length})</span>}
              </button>
            ))}
          </div>
        )}
        <div className="flex items-center gap-2.5 px-[14px] pb-2 pt-3">
          {t ? avatar(t) : null}
          <div className="flex min-h-[42px] min-w-0 flex-col justify-center">
            <div className="font-display text-[22px] leading-none text-secondary dark:text-foreground">{t ? fname(t) : "Pick a Team"}</div>
            {subLine(t, isLeft) && <div className="text-[12px] text-muted-foreground">{subLine(t, isLeft)}</div>}
          </div>
          <div className="ml-auto flex items-center gap-1.5">{paneTools(t, tab)}</div>
        </div>
        <div className="flex items-center gap-[18px] border-b border-border px-[14px]">
          {TABS.map(([k, label]) => (
            <button key={k} type="button" onClick={() => setTabs((s) => ({ ...s, [t]: k }))} className={`inline-flex h-10 items-center whitespace-nowrap border-b-2 text-[13px] font-semibold ${tab === k ? "border-primary text-foreground" : "border-transparent text-muted-foreground"}`}>{label} {tabCount(t, k)}</button>
          ))}
        </div>
        {dollarsFor === t && dollarsPanel(t)}
        {addsFor === t && addsPanel(t)}
        {swapFor === t && tab === "K" && swapPanel(t)}
        <div className="min-h-0 flex-1 overflow-auto">
          {t && tab !== "K" && rosterLoading(t) && <div className="px-4 py-4 text-[13px] text-muted-foreground">Loading the roster.</div>}
          {t && tab !== "K" && (
            <table className="w-full table-fixed border-separate border-spacing-0 text-[12px] tabular-nums" style={{ minWidth: (nameW ?? 178) + 9 + statCols.length * statW + (multi ? 118 : 0) }}>
              <thead className="sticky top-0 z-10">
                <tr>
                  <th scope="col" className={`${th} !pl-3 !text-left`} style={{ width: nameW }}>
                    {salaried(t) ? <button type="button" onClick={() => sortBy(t, "salary")} className="font-semibold">{headLabel(t, isLeft)}{sort?.col === "salary" ? (sort.desc ? " (Salary ▾)" : " (Salary ▴)") : ""}</button> : headLabel(t, isLeft)}
                  </th>
                  {multi && <th scope="col" className={`${th} !text-left`} style={{ width: 118 }}>Send To</th>}
                  {statCols.map((c, j) => (
                    <th key={c} scope="col" aria-sort={sort?.col === c ? (sort.desc ? "descending" : "ascending") : undefined} className={`${th} ${j === statCols.length - 1 ? (nameW ? "!pr-1.5" : "!pr-3") : ""}`} style={nameW ? undefined : { width: statW + (j === statCols.length - 1 ? 9 : 0) }}>
                      <button type="button" onClick={() => sortBy(t, c)} className="font-semibold">{heads[j]}{sort?.col === c ? (sort.desc ? " ▾" : " ▴") : ""}</button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((p, n) => {
                  const i = indexOfPlayer(t, p.playerId);
                  const on = i >= 0;
                  const cells = cellsFor(p, tab);
                  const bg = on ? "bg-primary/10" : n % 2 === 1 ? "bg-card" : "";
                  return (
                    <tr key={p.playerId} onClick={() => togglePlayer(t, p.playerId)} className="cursor-pointer hover:[&>td]:bg-primary/5">
                      <td className={`${td} ${bg} !pl-3 !text-left`}>
                        <div className="flex items-center gap-2">
                          <button type="button" role="checkbox" aria-checked={on} aria-label={`${on ? "Take" : "Add"} ${p.name} ${on ? "out of" : "to"} the trade`} onClick={(e) => { e.stopPropagation(); togglePlayer(t, p.playerId); }} className="flex items-center"><Box on={on} /></button>
                          <div className="min-w-0 text-left">
                            <div className="whitespace-nowrap text-[12.5px] font-semibold leading-4 text-primary" onClick={(e) => e.stopPropagation()}><PlayerName id={p.playerId} name={p.name} /></div>
                            <div className="flex items-center gap-1 whitespace-nowrap text-[11px] leading-[15px] text-muted-foreground">{playerSub(p, { held: true })}</div>
                          </div>
                        </div>
                      </td>
                      {multi && <td className={`${td} ${bg} !text-left`}>{on ? destSelect(i, t, p.name) : null}</td>}
                      {cells.map((v, j) => <td key={j} className={`${td} ${bg} ${j === cells.length - 1 ? (nameW ? "!pr-1.5" : "!pr-3") : ""} ${v === "-" ? "text-muted-foreground/60" : ""}`}>{v}</td>)}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {t && tab !== "K" && !rosterLoading(t) && rows.length === 0 && <div className="px-4 py-4 text-[13px] text-muted-foreground">Nobody here.</div>}
          {t && tab === "K" && (
            <table className="w-full border-separate border-spacing-0 text-[12px]">
              <thead className="sticky top-0 z-10"><tr><th scope="col" className={`${th} !pl-3 !text-left`}>{headLabel(t, isLeft)}</th>{multi && <th scope="col" className={`${th} !pr-3 !text-left`} style={{ width: 128 }}>Send To</th>}</tr></thead>
              <tbody>
                {teamPicks(t).map((x, n) => {
                  const i = indexOfPick(t, x.id);
                  const on = i >= 0;
                  const held = heldBy("picks", x.id);
                  const bg = on ? "bg-primary/10" : n % 2 === 1 ? "bg-card" : "";
                  return (
                    <tr key={x.id} onClick={() => togglePick(t, x.id)} className="cursor-pointer hover:[&>td]:bg-primary/5">
                      <td className={`${td} ${bg} !pl-3 !text-left`}>
                        <div className="flex items-center gap-2">
                          <button type="button" role="checkbox" aria-checked={on} aria-label={`${on ? "Take" : "Add"} the ${x.label} pick ${on ? "out of" : "to"} the trade`} onClick={(e) => { e.stopPropagation(); togglePick(t, x.id); }} className="flex items-center"><Box on={on} /></button>
                          <span className="whitespace-normal text-left"><span className="text-[12.5px] font-semibold">{tradePickTitle(x)}</span>{pickDetail(x) && <span className="ml-1.5 text-[11px] text-muted-foreground">{pickDetail(x)}</span>}{held && <span className="ml-1.5 text-[11px] text-amber-700 dark:text-amber-400">{held}</span>}</span>
                        </div>
                      </td>
                      {multi && <td className={`${td} ${bg} !pr-3 !text-left`}>{on ? destSelect(i, t, x.label) : null}</td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {t && tab === "K" && teamPicks(t).length === 0 && <div className="px-4 py-4 text-[13px] text-muted-foreground">No picks to trade.</div>}
        </div>
      </section>
    );
  };

  // Desktop before a partner is picked: the middle column asks, and the third lists the other teams.
  const pickSlot = left ? 1 : 0;
  const askTeam = (label: string) => (
    <section className="flex min-h-0 min-w-0 flex-col items-center justify-center gap-2 border-r border-border px-8 text-center">
      <h3 className="m-0 font-display text-[26px] font-normal leading-none text-secondary dark:text-foreground">{label}</h3>
      <p className="m-0 max-w-[300px] text-[13px] text-muted-foreground">{assets.length ? "Your checked players stay in the deal." : "Their roster opens here."}</p>
    </section>
  );
  const teamList = () => (
    <aside className="min-h-0 overflow-y-auto border-l border-border" aria-label="Teams">
      <FrameBand>{commissioner ? "Teams" : "Other Teams"}</FrameBand>
      {freeTeams("").filter((f) => f.id !== left).map((f) => (
        <button key={f.id} type="button" onClick={() => setTeam(pickSlot, f.id)} className="flex min-h-[54px] w-full items-center gap-3 border-b border-border/60 px-5 py-2 text-left hover:bg-primary/5">
          {avatar(f.id, 34)}
          <span className="min-w-0 text-[14px] font-semibold">{f.name}{f.manager && <span className="block text-[12px] font-normal text-muted-foreground">{f.manager}</span>}</span>
        </button>
      ))}
    </aside>
  );

  // The phone's list before a partner is picked: every team you could trade with, one tap away.
  const teamPicker = () => (
    <section className="flex min-h-0 min-w-0 flex-col">
      <div className="px-4 pb-2 pt-3">
        <div className="font-display text-[22px] leading-none">Pick a Team</div>
        <div className="mt-1 text-[12px] text-muted-foreground">{commissioner ? (assets.length ? "The checked players stay in the deal." : "Pick the other team in the deal, then check players on both rosters.") : assets.length ? "Your checked players stay in the deal." : "Check players on your roster first, or pick the team you want to trade with."}</div>
      </div>
      <div className="grid min-h-0 flex-1 content-start gap-2 overflow-y-auto px-4 pb-4">
        {freeTeams("").filter((f) => f.id !== left).map((f) => (
          <button key={f.id} type="button" onClick={() => setTeam(1, f.id)} className="flex items-center gap-3 rounded-lg border border-border bg-background px-3 py-2.5 text-left hover:border-primary hover:bg-primary/5">
            {avatar(f.id)}
            <span className="min-w-0 flex-1 text-[14px] font-semibold">{f.name}{noManager.has(f.id) && <span className="block text-[11.5px] font-normal text-muted-foreground">{NO_MANAGER_TAG}</span>}</span>
            <span className="whitespace-nowrap text-[12px] font-semibold text-primary">View Roster ›</span>
          </button>
        ))}
      </div>
    </section>
  );

  // ── The deal: a card per team, what it gets ──
  const condEditor = (i: number) => (
    <div className="mt-1.5 grid gap-2 rounded-md border border-border bg-background p-2 text-[12px]">
      <Select value={cond.kind} onChange={(v) => setCond(newPickCondition(v as PickCond["kind"], { teams: ctx.franchises.length, round: pickOf(assets[i].pickId)?.round ?? 2 }))} className={`h-9 ${PHONE_TEXT}`}>
        {allowedConds.includes("finish") && <option value="finish">{CONDITION_OPTIONS.finish}</option>}
        {allowedConds.includes("protect") && <option value="protect">{CONDITION_OPTIONS.protect}</option>}
        {allowedConds.includes("usage") && <option value="usage">{CONDITION_OPTIONS.usage}</option>}
      </Select>
      {cond.kind === "finish" && <div className="flex flex-wrap items-center gap-2">finishes <input type="number" min={1} max={ctx.franchises.length} value={cond.place ?? 1} onChange={(e) => setCond((c) => ({ ...c, place: Number(e.target.value) }))} className={`${inputCls} h-8 w-16 ${PHONE_TEXT}`} /> or worse: becomes round <input type="number" min={1} max={CONDITION_ROUNDS} value={cond.toRound ?? 1} onChange={(e) => setCond((c) => ({ ...c, toRound: Number(e.target.value) }))} className={`${inputCls} h-8 w-16 ${PHONE_TEXT}`} /></div>}
      {cond.kind === "protect" && <div className="flex flex-wrap items-center gap-2">protected inside the top <input type="number" min={1} max={ctx.franchises.length} value={cond.top ?? 3} onChange={(e) => setCond((c) => ({ ...c, top: Number(e.target.value) }))} className={`${inputCls} h-8 w-16 ${PHONE_TEXT}`} /> (it becomes next season&apos;s pick of the same round)</div>}
      {cond.kind === "usage" && <div className="flex flex-wrap items-center gap-2">if <Select value={cond.playerId ?? ""} onChange={(v) => { const pl = assets.find((x) => x.kind === "player" && x.playerId === v); setCond((c) => ({ ...c, playerId: v, franchiseId: pl?.to ?? c.franchiseId })); }} className={`h-8 w-44 ${PHONE_TEXT}`}><option value="">a traded player</option>{assets.filter((x) => x.kind === "player").map((x) => <option key={x.playerId} value={x.playerId}>{nameOf(x.playerId)} (to {fname(x.to)})</option>)}</Select> reaches <input type="number" min={1} max={162} value={cond.games ?? 20} onChange={(e) => setCond((c) => ({ ...c, games: Number(e.target.value), innings: undefined }))} className={`${inputCls} h-8 w-16 ${PHONE_TEXT}`} /> games: becomes round <input type="number" min={1} max={CONDITION_ROUNDS} value={cond.toRound ?? 1} onChange={(e) => setCond((c) => ({ ...c, toRound: Number(e.target.value) }))} className={`${inputCls} h-8 w-16 ${PHONE_TEXT}`} /></div>}
      <div className="flex gap-1.5"><SmallButton size="xs" onClick={() => { setCondition(i, cond); setCondFor(null); }}>Save Condition</SmallButton>{assets[i].condition && <SmallButton size="xs" variant="outline" onClick={() => { setCondition(i, null); setCondFor(null); }}>Remove</SmallButton>}</div>
    </div>
  );
  const condButton = (a: TableAsset, i: number) => {
    const pick = pickOf(a.pickId);
    // A new condition opens on a kind the league allows (X08), so a league without finish conditions never saves one.
    const kind = allowedConds.find((k): k is PickCond["kind"] => k !== "swap") ?? "finish";
    const fresh: PickCond = newPickCondition(kind, { teams: ctx.franchises.length, round: pick?.round ?? 2 });
    return <button type="button" className="text-[11.5px] font-semibold text-primary hover:underline" onClick={() => { setCondFor(condFor === i ? null : i); setCond(a.condition ?? fresh); }}>{a.condition ? "Change Condition" : "+ Condition"}</button>;
  };
  // Retained salary (a contract league with it on, step 2b; tradeOffer.retained): the sending team keeps part of his salary.
  const retainOpts = offer.retained ? Array.from(new Set([0, ...Array.from({ length: Math.floor(offer.retained.maxPct / 10) }, (_, j) => (j + 1) * 10), offer.retained.maxPct])).sort((x, y) => x - y) : [];
  const setRetain = (i: number, patch: Partial<TableAsset>) => setAssets((as) => as.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const linkSelect = "cursor-pointer appearance-none bg-transparent !text-[16px] font-bold text-primary sm:!text-[11.5px]";
  const retainRow = (a: TableAsset, i: number) => (
    <div className="flex flex-wrap items-center gap-x-1 px-3 pb-2 text-[11.5px] text-muted-foreground">
      <span>Salary kept by {isMe(a.from) ? "you" : fname(a.from)}:</span>
      <label className="relative inline-flex items-center gap-0.5 font-bold text-primary">
        <select aria-label="Salary kept" value={String(a.retainPct ?? 0)} onChange={(e) => { const v = Number(e.target.value); setRetain(i, { retainPct: v || undefined, ...(v ? {} : { retainSeasons: undefined }) }); }} className={linkSelect}>{retainOpts.map((p) => <option key={p} value={p}>{p === 0 ? "None" : `${p}%`}</option>)}</select>
        <span aria-hidden>▾</span>
      </label>
      {Number(a.retainPct ?? 0) > 0 && (
        <label className="relative inline-flex items-center gap-0.5 font-bold text-primary">
          <span className="font-normal text-muted-foreground">for</span>
          <select aria-label="Seasons kept" value={String(a.retainSeasons ?? "")} onChange={(e) => setRetain(i, { retainSeasons: e.target.value ? Number(e.target.value) : undefined })} className={linkSelect}>{["", ...Array.from({ length: offer.retained?.maxSeasons ?? 5 }, (_, j) => String(j + 1))].map((s) => <option key={s} value={s}>{s === "" ? "The Rest of His Deal" : s === "1" ? "This Season" : `${s} Seasons`}</option>)}</select>
          <span aria-hidden>▾</span>
        </label>
      )}
    </div>
  );
  const removeBtn = (a: TableAsset, i: number) => <button type="button" aria-label={`Take ${assetLabel(a)} out of the trade`} onClick={() => removeAsset(i)} className={`${HIT} text-[15px] leading-none text-muted-foreground hover:text-foreground`}>✕</button>;
  /** One row of a deal card: the house player line, a pick, dollars or a drop, with ✕. */
  const sub = wide ? "text-[11px]" : "text-[10.5px]";
  const miniRow = ({ a, i }: { a: TableAsset; i: number }) => {
    const p = a.kind === "player" || a.kind === "drop" ? rowOf(a.playerId) : null;
    const x = a.kind === "pick" ? pickOf(a.pickId) : null;
    return (
      <div key={i}>
        <div className="grid grid-cols-[minmax(0,1fr)_auto_18px] items-center gap-2 px-3 py-2 text-[12.5px]">
          {a.kind === "player" ? (
            <div className="min-w-0">
              <div className={`whitespace-nowrap font-semibold leading-[19px] text-primary ${wide ? "text-[13px]" : ""}`}>{p ? <PlayerName id={a.playerId!} name={p.name} /> : nameOf(a.playerId)}</div>
              {p && <div className={`flex items-center gap-1 whitespace-nowrap ${sub} leading-4 text-muted-foreground`}>{playerSub(p)}</div>}
              {multi && <div className={`${sub} text-muted-foreground`}>From {isMe(a.from) ? "you" : fname(a.from)}</div>}
            </div>
          ) : a.kind === "drop" ? (
            <div className="min-w-0"><div className="font-semibold leading-[19px]">Drops {p?.name ?? nameOf(a.playerId)}</div><div className={`${sub} leading-4 text-muted-foreground`}>To make room on the roster</div></div>
          ) : (
            <div className="min-w-0">
              <div className="font-semibold leading-[19px]">{x ? tradePickTitle(x) : assetLabel(a)}</div>
              {(x || multi) && <div className={`${sub} leading-4 text-muted-foreground`}>{[x ? pickDetail(x) : null, x && a.condition ? describeCondition(a.condition as any, x, fname, (id) => nameOf(id)) : null, multi ? `From ${isMe(a.from) ? "you" : fname(a.from)}` : null].filter(Boolean).join(" · ")}</div>}
              {a.kind === "pick" && allowedConds.some((k) => k !== "swap") && <div className="pt-0.5">{condButton(a, i)}</div>}
            </div>
          )}
          <span />
          {removeBtn(a, i)}
        </div>
        {a.kind === "pick" && condFor === i && <div className="px-3 pb-2">{condEditor(i)}</div>}
        {/* The sender keeps part of his salary: your own players (board D-Build), or a share the other side already set. */}
        {a.kind === "player" && offer.retained && (commissioner || isMe(a.from) || Number(a.retainPct ?? 0) > 0) && retainRow(a, i)}
      </div>
    );
  };
  const staged = !multi && !teams[1] && !!left;
  const firstSide = (t: string) => isMe(t) || (!me || commissioner ? t === left : false);
  const cardTeams = staged ? [""] : [...named].sort((a, b) => Number(!firstSide(a)) - Number(!firstSide(b)));
  /** A side's salary coming in: the salaries on its player lines added up, where the league pays salaries. */
  const salaryIn = (items: { a: TableAsset }[]) => {
    const sal = items.filter(({ a }) => a.kind === "player").map(({ a }) => salaryNumber(rowOf(a.playerId)?.cost));
    return sal.some((v) => v != null) ? `${moneyText(sal.reduce<number>((s, v) => s + (v ?? 0), 0))} Salary` : "";
  };
  const dealCard = (t: string) => {
    const items = t === "" ? assets.map((a, i) => ({ a, i })).filter(({ a }) => a.from === left && a.kind !== "drop") : gets(t);
    const drops = t === "" ? [] : dropsOf(t);
    const navy = t === "" || firstSide(t);
    const head = t === "" ? (isMe(left) ? "You Send" : `${fname(left)} Sends`) : isMe(t) ? "You Get" : `${fname(t)} Get`;
    const empty = t === "" ? (commissioner ? `Check players on ${fname(left)}'s roster.` : "Check players on your roster.") : isMe(t) ? "Check players on their roster." : !multi && !commissioner ? "Check players on your roster." : `Nothing yet. Check a player and send it to ${fname(t)}.`;
    return (
      <div key={t || "staged"} className="overflow-hidden rounded-[9px] border border-border bg-background">
        <div className={`flex items-center gap-2 px-3 py-[7px] ${navy ? "bg-secondary text-secondary-foreground" : "border-b-2 border-secondary bg-background text-foreground"}`} style={navy ? ({ "--tb-ava-bg": "rgba(255,255,255,.16)" } as CSSProperties) : undefined}>
          {(t || left) ? <Avatar text={teamInitials(fname(t || left))} src={flogo(t || left)} size={wide ? 26 : 24} onTeamColor={navy} textSize={wide ? 11 : 8} /> : null}
          <b className="font-display text-[17px] font-normal leading-none">{head}</b>
          <span className="ml-auto font-display text-[19px] leading-none">{salaryIn(items)}</span>
        </div>
        {items.length === 0 && drops.length === 0 && <div className="px-3 py-2.5 text-[12px] text-muted-foreground">{empty}</div>}
        {items.map(miniRow)}
        {drops.map(miniRow)}
      </div>
    );
  };
  const countLine = cardTeams.filter(Boolean).length >= 2 ? cardTeams.map((t) => gets(t).length).join(" for ") : "";

  // A counter's "<Team> said" (Should Fix 5): the other side's words from the offer, never "You offered".
  const saidBlock = () => {
    const said = (init.thread ?? []).filter((m) => m.text && !(me && m.by === me));
    if (!said.length) return null;
    return (
      <div className="grid gap-2">
        {said.map((m, j) => (
          <div key={j} className="grid grid-cols-[28px_minmax(0,1fr)] gap-2 rounded-[9px] border border-border bg-card px-3 py-2.5 text-[12.5px]">
            {m.by === "commissioner" ? <Avatar text="C" size={28} /> : avatar(m.by, 28)}
            <div className="min-w-0">
              <div><span className="font-bold">{m.by === "commissioner" ? "The commissioner said" : `${fname(m.by)} said`}</span>{m.at && <span className="ml-1.5 text-[11px] text-muted-foreground">{when(m.at)}</span>}</div>
              <div className="mt-0.5 whitespace-pre-wrap break-words">{m.text}</div>
            </div>
          </div>
        ))}
      </div>
    );
  };

  // The viewer's drops when the deal puts them over the roster limit: Send waits until they are picked.
  const myRows = me ? rosters[me]?.players ?? [] : [];
  const sentIds = new Set(assets.filter((a) => a.from === me && a.kind === "player").map((a) => a.playerId));
  const dropList = (need: number) => me ? (
    <div className="mt-2">
      <PickList label={`Pick ${need} to Drop`} items={myRows.filter((r) => !sentIds.has(r.playerId)).map((r) => ({ id: r.playerId, label: r.name ?? r.playerId, sub: posList(r.positions).join(", ") }))} selected={new Set(assets.filter((a) => a.kind === "drop" && a.from === me).map((a) => a.playerId!))} onToggle={(id) => { const i = assets.findIndex((a) => a.kind === "drop" && a.playerId === id); if (i >= 0) removeAsset(i); else addAsset({ kind: "drop", playerId: id, from: me, to: me }); }} />
    </div>
  ) : null;
  const myDropsPicked = assets.some((a) => a.kind === "drop" && a.from === me);
  const checkRow = (c: BuilderCheck, short = false) => (
    <div key={c.key} role={c.tone === "block" ? "alert" : undefined} className={`grid grid-cols-[18px_minmax(0,1fr)] gap-2 text-[12.5px] leading-[1.4] ${CHECK_TONE[c.tone]}`}>
      <CheckMark tone={c.tone} />
      <span className="min-w-0">
        {c.title && (short ? c.title : <b className="font-bold">{c.title}</b>)}{!short && c.text ? <>{c.title ? " " : ""}{c.text}</> : null}
        {c.fixTeam && <> <button type="button" data-no-touch-target onClick={() => showFix(c.fixTeam!)} className={`${HIT} font-bold text-primary ${short ? "" : "underline"}`}>{short ? "Show Fixes" : "Show Players That Fix It"}</button></>}
        {!short && c.pickDrops ? dropList(c.pickDrops) : null}
      </span>
    </div>
  );
  // Drops already picked stay listed (to take one back) once the count fits.
  const keptDrops = !checks.some((c) => c.pickDrops) && myDropsPicked ? dropList(0) : null;

  const noteLabel = init.editOf ? "Note About the Change" : commissioner ? "Note to Both Teams" : multi ? "Note to the Other Teams" : `Note to ${fname(teams[1])}`;
  const calcHref = () => {
    const side = isMe(left) || commissioner ? left : me ?? left;
    const q = new URLSearchParams();
    const give = assets.filter((a) => a.kind === "player" && a.from === side).map((a) => a.playerId!);
    const get = assets.filter((a) => a.kind === "player" && a.to === side).map((a) => a.playerId!);
    if (give.length) q.set("a", give.join(","));
    if (get.length) q.set("b", get.join(","));
    const qs = q.toString();
    return `${tradePageFor(ctx.leagueType)}${qs ? `?${qs}` : ""}`;
  };
  const noteAndLink = () => (
    <div className="px-4 pb-3.5">
      <label htmlFor="trade-note" className="mb-1 block text-[11px] font-bold text-muted-foreground">{noteLabel}</label>
      <textarea id="trade-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder={multi ? "Why this works for everyone" : "Why this works for both teams"} maxLength={500} className="min-h-[64px] w-full resize-y rounded-md border border-border bg-background px-2.5 py-2 text-[16px] leading-snug" />
      {HAS_TRADE_CALCULATOR && <a href={calcHref()} target="_blank" rel="noopener" className="mt-1.5 inline-block text-[12px] font-bold text-primary hover:text-primary/80">Open This Deal in the Trade Calculator ›</a>}
    </div>
  );
  /** The deal as the rail and the phone's sheet show it: cards, checks, note. */
  const dealBody = () => (
    <>
      <div className={`flex flex-col gap-2.5 ${wide ? "px-3.5" : "px-4"}`}>
        {saidBlock()}
        {cardTeams.map(dealCard)}
        {!wide && addTeamBtn() && <div>{addTeamBtn()}</div>}
      </div>
      {(checks.length > 0 || keptDrops) && <div className="flex flex-col gap-1.5 px-4 pb-3 pt-3.5">{checks.map((c) => checkRow(c))}{keptDrops}</div>}
      {checks.length === 0 && !ready && <div className="px-4 py-3 text-[12.5px] text-muted-foreground">{named.length < 2 ? (commissioner ? "Pick both teams, then check players on each roster." : "Pick a team, then check players on both rosters.") : "Check players to build the deal."}</div>}
      {noteAndLink()}
    </>
  );
  const sendBtn = () => <BigButton onClick={submit} disabled={sendOff}>{sendLabel}</BigButton>;

  // ── Phone ──
  const phoneTeamNow = named.includes(phoneTeam) ? phoneTeam : named[1] ?? named[0] ?? "";
  const phoneRows = (t: string, tab: Tab) => {
    const cols = colsFor(tab);
    return tabRows(t, tab).map((p) => {
      const on = indexOfPlayer(t, p.playerId) >= 0;
      const cells = cellsFor(p, tab);
      const line = tab === "M" ? `Age ${cells[0]} · ETA ${cells[1]}` : cells.every((v) => v === "-") ? `No ${season ?? ""} stats yet`.replace("  ", " ") : `${season ? `${season}: ` : ""}${cells.map((v, j) => (cols[j] === "AVG" ? v : `${v} ${catLabel(cols[j], sctx)}`)).join(" · ")}`;
      const i = indexOfPlayer(t, p.playerId);
      return (
        <div key={p.playerId} className={`border-b border-border ${on ? "bg-primary/10" : ""}`}>
          <label className="grid cursor-pointer grid-cols-[26px_minmax(0,1fr)] items-center gap-2 px-[14px] py-[9px]">
            <input type="checkbox" checked={on} onChange={() => togglePlayer(t, p.playerId)} aria-label={`${on ? "Take" : "Add"} ${p.name} ${on ? "out of" : "to"} the trade`} className="h-4 w-4 accent-[hsl(var(--primary))]" />
            <span className="min-w-0">
              <span className="block whitespace-nowrap text-[13px] font-semibold leading-[19px] text-primary">{p.name}</span>
              <span className="flex items-center gap-1 whitespace-nowrap text-[10.5px] leading-4 text-muted-foreground">{playerSub(p, { years: false, held: true })}</span>
              <span className="mt-px block text-[10.5px] text-muted-foreground">{line}</span>
            </span>
          </label>
          {multi && on && <div className="px-[14px] pb-2 pl-[48px]">{destSelect(i, t, p.name)}</div>}
        </div>
      );
    });
  };
  const phonePicks = (t: string) => teamPicks(t).map((x) => {
    const i = indexOfPick(t, x.id);
    const on = i >= 0;
    return (
      <div key={x.id} className={`border-b border-border ${on ? "bg-primary/10" : ""}`}>
        <label className="grid cursor-pointer grid-cols-[26px_minmax(0,1fr)] items-center gap-2 px-[14px] py-[11px]">
          <input type="checkbox" checked={on} onChange={() => togglePick(t, x.id)} aria-label={`${on ? "Take" : "Add"} the ${x.label} pick ${on ? "out of" : "to"} the trade`} className="h-4 w-4 accent-[hsl(var(--primary))]" />
          <span className="min-w-0 text-[13px]"><span className="font-semibold">{tradePickTitle(x)}</span>{pickDetail(x) && <span className="block text-[10.5px] text-muted-foreground">{pickDetail(x)}</span>}</span>
        </label>
        {multi && on && <div className="px-[14px] pb-2 pl-[48px]">{destSelect(i, t, x.label)}</div>}
      </div>
    );
  });
  /** The tray's column of names for one side: "Jackson Merrill $32 salary". */
  const trayNames = (items: { a: TableAsset }[]) => items.length === 0 ? <span className="text-muted-foreground">Nothing yet</span> : items.map(({ a }, j) => {
    const p = a.kind === "player" ? rowOf(a.playerId) : null;
    const sal = p ? salaryNumber(p.cost) : null;
    return <div key={j}><b>{a.kind === "player" ? nameOf(a.playerId) : assetLabel(a)}</b>{sal != null ? ` ${moneyText(sal)} salary` : ""}</div>;
  });
  const traySides = (): { label: string; items: { a: TableAsset; i: number }[] }[] => {
    if (!multi && !commissioner && me && named.includes(me)) return [{ label: "You Get", items: gets(me) }, { label: "You Send", items: assets.map((a, i) => ({ a, i })).filter(({ a }) => a.from === me && a.kind !== "drop") }];
    return named.map((t) => ({ label: isMe(t) ? "You Get" : `${fname(t)} Gets`, items: gets(t) }));
  };
  const firstBlock = checks.find((c) => c.tone === "block");
  const phone = () => {
    const t = phoneTeamNow;
    const tab = tabOf(t);
    const segs = [...named, ...(!multi && !teams[1] ? [""] : [])];
    return (
      <div className="relative -mx-5 -mb-5 -mt-5 flex h-[calc(100dvh_-_var(--fr-ad-footer-h,0px)_-_47px)] flex-col bg-background">
        <div className="flex items-center gap-2 border-b border-border bg-background px-3 py-2">
          <span className="text-[11px] font-bold text-muted-foreground">{commissioner ? "Teams" : "With"}</span>
          {commissioner && teamPick(left, (v) => setTeam(0, v), freeTeams(left), "First team")}
          {!multi && teamPick(teams[1] ?? "", (v) => setTeam(1, v), freeTeams(teams[1] ?? "").filter((f) => f.id !== left), "Trade with")}
          {multi && <span className="flex-1 text-[13px] font-semibold">{partners.filter(Boolean).map(fname).join(", ")}</span>}
        </div>
        <div className="mx-3 mt-2 flex rounded-md border border-border p-[3px]">
          {segs.map((x) => (
            <button key={x || "pick"} type="button" onClick={() => setPhoneTeam(x)} aria-pressed={x === t} className={`min-w-0 flex-1 rounded py-2 text-[13px] font-semibold ${x === t ? "bg-secondary text-secondary-foreground" : "text-muted-foreground"}`}>
              {x === "" ? "Pick a Team" : isMe(x) ? "My Roster" : fname(x)}
            </button>
          ))}
        </div>
        <div className="mt-1.5 min-h-0 flex-1 overflow-y-auto bg-background">
          {!t ? teamPicker() : (
            <>
              <div className="flex items-center gap-[14px] px-[14px] pb-2 pt-1 text-[12.5px] font-semibold text-muted-foreground">
                {TABS.map(([k, label]) => <button key={k} type="button" data-no-touch-target onClick={() => setTabs((s) => ({ ...s, [t]: k }))} className={`${HIT} whitespace-nowrap border-b-2 pb-1 ${tab === k ? "border-primary text-foreground" : "border-transparent"}`}>{label} {tabCount(t, k)}</button>)}
                <span className="ml-auto flex items-center gap-3">{paneTools(t, tab, true)}</span>
              </div>
              {dollarsFor === t && dollarsPanel(t)}
              {addsFor === t && addsPanel(t)}
              {swapFor === t && tab === "K" && swapPanel(t)}
              <div className="border-t border-border">
                {tab !== "K" && rosterLoading(t) && <div className="px-[14px] py-3 text-[13px] text-muted-foreground">Loading the roster.</div>}
                {tab !== "K" && phoneRows(t, tab)}
                {tab === "K" && phonePicks(t)}
                {tab === "K" && teamPicks(t).length === 0 && <div className="px-[14px] py-3 text-[13px] text-muted-foreground">No picks to trade.</div>}
              </div>
            </>
          )}
        </div>
        {/* The docked deal (board P-Build): tap to open the whole deal. */}
        <div className="border-t-2 border-secondary bg-background shadow-[0_-8px_20px_rgba(19,35,57,.12)]">
          <button type="button" onClick={() => setDealOpen(true)} className="block w-full text-left" aria-label="Open the deal">
            <div className="flex items-center gap-2 px-[14px] pb-1 pt-2">
              <b className="font-display text-[20px] font-normal leading-none text-secondary dark:text-foreground">The Deal</b>
              <span className="text-[12px] text-muted-foreground">{countLine ? `${countLine} · ` : ""}tap to open</span>
              {problems > 0 && <span className="ml-auto text-[12px] font-bold text-[#b00f0f] dark:text-red-400">{problemsLabel(problems)}</span>}
            </div>
            {assets.length > 0 && (
              <div className="grid gap-2 px-[14px] pb-1.5 text-[12px]" style={{ gridTemplateColumns: `repeat(${Math.min(traySides().length, 2)}, minmax(0, 1fr))` }}>
                {traySides().map((s) => <div key={s.label} className="min-w-0"><span className="text-[11px] font-bold text-muted-foreground">{s.label}</span>{trayNames(s.items)}</div>)}
              </div>
            )}
          </button>
          {firstBlock && <div className="mx-[14px] mb-1.5 [&>div]:text-[12px]">{checkRow(firstBlock, true)}</div>}
          <div className="border-t border-border px-3 pb-[26px] pt-2.5">{sendBtn()}</div>
        </div>
        {dealOpen && (
          <div className="absolute inset-0 z-30">
            <button type="button" aria-label="Close the deal" onClick={() => setDealOpen(false)} className="absolute inset-0 bg-[rgba(15,23,42,.45)]" />
            <div role="dialog" aria-label="The Deal" className="absolute inset-x-0 bottom-0 flex max-h-[88%] flex-col rounded-t-2xl bg-card shadow-[0_-12px_40px_rgba(15,23,42,.25)]">
              <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-border" />
              <div className="flex items-baseline justify-between px-4 pb-2.5 pt-2">
                <h3 className="m-0 font-display text-[22px] leading-none text-secondary dark:text-foreground">The Deal</h3>
                <span className="flex items-center gap-3"><span className="font-display text-[20px] text-muted-foreground">{countLine}</span><button type="button" data-no-touch-target onClick={() => setDealOpen(false)} aria-label="Close the deal" className={`${HIT} flex h-8 w-8 items-center justify-center rounded-md border border-border bg-background`}>✕</button></span>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">{dealBody()}</div>
              <div className="grid grid-cols-[1fr_1.6fr] gap-2 border-t border-border bg-background px-4 pb-[26px] pt-3">
                <BigButton variant="outline" onClick={() => setDealOpen(false)}>Back</BigButton>
                {sendBtn()}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };
  const phoneHead = (
    <div className="flex h-11 items-center justify-between gap-2 border-b border-border bg-background px-3">
      <button type="button" data-sheet-close data-no-touch-target onClick={onClose} aria-label="Close" className={`${HIT} flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border text-primary`}>✕</button>
      <div className="min-w-0 flex-1 text-center font-display text-[19px] leading-none">{title}</div>
      <span className="w-8" />
    </div>
  );

  if (wide) {
    const picking = !left || !activePartner;
    return (
      <NavyDialog title={title} onClose={onClose} width={1400} right={barTools()} bodyClass="!overflow-hidden"
        info={<span>{season ? `Stats are ${season} season totals. ` : ""}Sort by any column.</span>}
        foot={<><SmallButton className="ml-auto" variant="outline" onClick={onClose}>Cancel</SmallButton>{!picking && <SmallButton onClick={submit} disabled={sendOff}>{sendLabel}</SmallButton>}</>}>
        <div className="grid h-[calc(100dvh_-_var(--fr-ad-footer-h,0px)_-_144px)] max-h-[900px] min-h-0" style={{ gridTemplateColumns: `minmax(0,1fr) minmax(0,1fr) ${RAIL}px` }}>
          {left ? pane(left, true) : askTeam("Pick the First Team")}
          {activePartner ? pane(activePartner, false) : askTeam(commissioner ? "Pick the Other Team" : "Pick a Team to Trade With")}
          {picking ? teamList() : (
            <aside className="min-h-0 overflow-y-auto border-l border-border">
              <div className="flex items-baseline justify-between px-3.5 pb-2.5 pt-3.5">
                <h3 className="m-0 font-display text-[22px] font-normal leading-none text-secondary dark:text-foreground">The Deal</h3>
                {countLine && <span className="font-display text-[20px] text-muted-foreground">{countLine}</span>}
              </div>
              {dealBody()}
            </aside>
          )}
        </div>
      </NavyDialog>
    );
  }
  return <Sheet title={title} onClose={onClose} wide="xl" tall head={phoneHead}>{phone()}</Sheet>;
}

/** FAAB, next season's FAAB or cap space, paid by one team. Its own component so the amount survives a recheck. */
function DollarsForm({ team, fname, faabOn, nextFaabOn, capOn, capSeasons, loans, seasonYear, faabOf, onAdd }: {
  team: string; fname: (id: string) => string; faabOn: boolean; nextFaabOn: boolean; capOn: boolean; capSeasons: number; loans: boolean; seasonYear: number;
  faabOf: (team: string, next: boolean) => number | null; onAdd: (a: Omit<TableAsset, "from" | "to">) => void;
}) {
  const [d, setD] = useState({ kind: faabOn ? "faab" : "cap_space", amount: "", season: String(seasonYear) });
  return (
    <div className="flex flex-wrap items-end gap-2 border-b border-border bg-muted/30 p-3">
      <span className="w-full text-[12px] font-semibold">{fname(team)} Sends</span>
      <Select value={d.kind} onChange={(v) => setD((x) => ({ ...x, kind: v, season: String(seasonYear) }))} className={`h-9 !w-auto min-w-[220px] ${PHONE_TEXT}`}>
        {faabOn && <option value="faab">FAAB this season{faabOf(team, false) != null ? ` (${fmtMoney(faabOf(team, false)!)} available)` : ""}</option>}
        {nextFaabOn && <option value="faab_next">FAAB for {seasonYear + 1}{faabOf(team, true) != null ? ` (${fmtMoney(faabOf(team, true)!)} available)` : ""}</option>}
        {capOn && <option value="cap_space">{loans ? "Cap space (this season is a loan)" : "Cap space"}</option>}
      </Select>
      <input type="number" min={1} placeholder="Amount" aria-label="Amount" value={d.amount} onChange={(e) => setD((x) => ({ ...x, amount: e.target.value }))} className={`${inputCls} h-9 w-28 ${PHONE_TEXT}`} />
      {d.kind === "cap_space" && capSeasons > 1 && <Select value={d.season} onChange={(v) => setD((x) => ({ ...x, season: v }))} className={`h-9 !w-24 ${PHONE_TEXT}`}>{Array.from({ length: capSeasons }, (_, i) => String(seasonYear + i)).map((s) => <option key={s} value={s}>{s}</option>)}</Select>}
      <SmallButton disabled={!(Number(d.amount) > 0)} onClick={() => {
        const amount = Number(d.amount);
        const kind = d.kind === "faab_next" ? "faab" : (d.kind as TableAsset["kind"]);
        const season = d.kind === "faab_next" ? seasonYear + 1 : d.kind === "cap_space" && Number(d.season) !== seasonYear ? Number(d.season) : undefined;
        onAdd({ kind, amount, ...(season ? { season } : {}) });
      }}>Add</SmallButton>
    </div>
  );
}

/** Some of one team's adds for this season or next, where the league trades them. */
function AddsForm({ team, fname, seasonYear, left, onAdd }: { team: string; fname: (id: string) => string; seasonYear: number; left: { thisSeason: number | null; nextSeason: number | null } | null; onAdd: (a: Omit<TableAsset, "from" | "to">) => void }) {
  const [amount, setAmount] = useState("");
  const [season, setSeason] = useState(String(seasonYear));
  const option = (year: number, n: number | null | undefined) => <option value={year}>{year} adds{n != null ? ` (${n} left)` : ""}</option>;
  return (
    <div className="flex flex-wrap items-end gap-2 border-b border-border bg-muted/30 p-3">
      <span className="w-full text-[12px] font-semibold">{fname(team)} Sends</span>
      <Select value={season} onChange={setSeason} className={`h-9 !w-auto  ${PHONE_TEXT}`}>{option(seasonYear, left?.thisSeason)}{option(seasonYear + 1, left?.nextSeason)}</Select>
      <input type="number" min={1} step={1} placeholder="Adds" aria-label="Adds" value={amount} onChange={(e) => setAmount(e.target.value)} className={`${inputCls} h-9 !w-20 ${PHONE_TEXT}`} />
      <SmallButton disabled={!(Number.isInteger(Number(amount)) && Number(amount) > 0)} onClick={() => onAdd({ kind: "adds", amount: Number(amount), season: Number(season) })}>Add</SmallButton>
    </div>
  );
}

export const useTableInit = (init: TradeInit) => useMemo(() => init, [init]);
