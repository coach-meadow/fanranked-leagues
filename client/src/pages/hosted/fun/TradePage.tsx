import { siteName } from "../../../../../league-site/identity";
/**
 * The trade page: one trade in every state.
 * Desktop: "‹ Trade Market", the Bebas title with its status chip and the meta line, the four-step tracker, the deal
 * card (your side on the left, each side's salary in its band, house player lines), the facts row (salary in and
 * out, cap room and active roster before and after), the details panel (Players, Salary and Cap, Share) with the one
 * link to the Trade Calculator, and the right rail: Your Move (the state's buttons, the note under them, the checks)
 * and Talk It Over. Phone: the same page, compact, with Decline, Counter and Accept on a bar fixed at the bottom.
 *
 * Facts, not verdicts: no dollar values, ranks, meters, category swings, lineup or fit reads and no keeper value.
 * Opens from the Trade Market, from ?trade=<id> (every notification links here) and from the inbox. What the viewer
 * may do is the server's `can`; what the state reads as is tradeView.ts.
 */
import "./tradeFlowStyles";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { offerExpiryHours } from "@shared/hosted/transactions";
import type { TradeDealSide, TradeDollars, TradeMessage } from "@shared/hosted/trades";
import { barTitle, CALCULATOR_LABEL, pageMoves, threadAuthor, threadEvent, tradePageFacts } from "@shared/hosted/tradeFlowPage";
import { capRoomText, salaryOf } from "@shared/hosted/tradePageBlocks";
import { FLAG_BUTTON, reasonCopyFor } from "@shared/hosted/tradeReasonCopy";
import { fmtMoney } from "@shared/hosted/money";
import { posList } from "@shared/hosted/playerPositions";
import { TeamBadge } from "@/components/ui/team-badge";
import { HAS_TRADE_CALCULATOR } from "@/lib/sitePages";
import { errMsg, useSheetChrome } from "./Sheet";
import { invalidateLeague } from "./leagueKeys";
import { AcceptSheet } from "./AcceptSheet";
import { ShareCardPreview } from "./InviteSheet";
import { TradeReasonSheet } from "./TradeReasonSheet";
import { TradeCounterSheet, type OfferDrop } from "./TradeCounterSheet";
import { REASON_COPY, REASON_PATH, REVERSE_COPY, reasonBody, resolveToast, staleOffer, type ReasonKind } from "./tradeCopy";
import { TradeTable, type TradeInit } from "./TradeTable";
import { tableInit } from "./tradeInit";
import { useWideScreen } from "./TradeDeal";
import { CheckRow, DealCard, DealMini, FactTile, MetaLine, StatusChip, TeamAva, Tracker, rosterSpot, sidesOf, statLine, type CardTeam } from "./TradeDealCard";
import { useOpenTradeReport } from "./tradeReportNav";
import type { PanelCtx } from "./TradesPanel";
import { acceptBarNote, acceptNote, calculatorHref, commentOpen, counterChangeLine, counterIdOf, etShort, factsFromList, factsFromPage, stateNote, tradeView, type TradeCheck, type TradeView } from "@shared/hosted/tradeFlowView";

type Tab = "players" | "cap" | "share";

/** A move a trade's row starts here (Accept, Counter, Decline, Withdraw on the League tab's Trade Offers). */
export type TradeStart = "accept" | "counter" | "decline" | "withdraw";

export function TradePage({ ctx, tradeId, start, onClose, onOpenTrade }: { ctx: PanelCtx; tradeId: string; /** The move to open with, once the page and its checks have read; a held move just shows why. */ start?: TradeStart | null; onClose: () => void; /** Move the page to another trade (a counter). */ onOpenTrade?: (id: string) => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const wide = useWideScreen("(min-width: 900px)");
  const panel = useRef<HTMLDivElement>(null);
  useSheetChrome(onClose, panel);
  const key = `/api/hosted/leagues/${ctx.leagueId}/trades/${tradeId}/page`;
  const listKey = `/api/hosted/leagues/${ctx.leagueId}/trades`;
  const { data, isLoading, error, refetch } = useQuery<any>({ queryKey: [key], staleTime: 30_000 });
  const list = useQuery<any>({ queryKey: [listKey] });
  // A counter from here needs the league's picks too (T5): without them its Picks tabs were empty.
  const picks = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/picks/values`], staleTime: 5 * 60_000 });
  const t = data?.trade;
  const open = t?.status === "offered" || t?.status === "accepted";
  // The deal check (roster counts and cap rules after the deal): the facts row and the checks read it while the trade is open.
  const preview = useQuery<any>({
    queryKey: [`/api/hosted/leagues/${ctx.leagueId}/trades/preview`, tradeId, t?.status ?? "", (t?.assets ?? []).length],
    queryFn: async () => (await apiRequest("POST", `/api/hosted/leagues/${ctx.leagueId}/trades/preview`, { assets: t.assets })).json(),
    enabled: !!t && open, staleTime: 60_000,
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [commentErr, setCommentErr] = useState<string | null>(null);
  const [accepting, setAccepting] = useState(false);
  const [countering, setCountering] = useState(false);
  const [asking, setAsking] = useState<ReasonKind | null>(null);
  const [reversing, setReversing] = useState(false);
  const [table, setTable] = useState<TradeInit | null>(null);
  const [tab, setTab] = useState<Tab>("players");
  const [copied, setCopied] = useState(false);
  // Should Fix 14: after a counter from here, the page moves to the counter instead of staying on the closed offer.
  const [afterCounter, setAfterCounter] = useState(false);
  const openReport = useOpenTradeReport();
  const me = ctx.myFranchiseId;
  // The clock words read one moment per mount (the list refetches, and remounts, as trades change).
  const [nowMs] = useState(() => Date.now());
  useEffect(() => { setCopied(false); setTab("players"); }, [tradeId]);

  const teamsById = useMemo(() => new Map<string, CardTeam>(ctx.franchises.map((f) => [f.id, f])), [ctx.franchises]);
  const fname = (id: string) => (data?.teams ?? []).find((x: any) => x.id === id)?.name ?? teamsById.get(id)?.name ?? (id === "system" ? `${siteName()}` : id === "commissioner" ? "The commissioner" : "A team");
  const facts = data ? factsFromPage(data) : null;
  const view: TradeView | null = facts ? tradeView(facts, { me, name: fname, settings: ctx.settings, nowMs }) : null;
  const can = data?.can ?? {};
  const deal: TradeDollars | null = data?.blocks?.deal?.teams?.length ? data.blocks.deal : null;

  useEffect(() => {
    if (!afterCounter || !facts || facts.status !== "countered") return;
    const id = counterIdOf(facts, list.data?.trades);
    if (id && onOpenTrade) { setAfterCounter(false); onOpenTrade(id); }
  }, [afterCounter, facts?.status, list.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = () => { invalidateLeague(qc, ctx.leagueId); qc.invalidateQueries({ queryKey: [key] }); };
  // `done` names what happened from the result (TRADE-7: an Approve on a held trade has not taken effect yet).
  const act = async (path: string, body: any, label: string, done?: (r: any) => string) => {
    setBusy(label);
    try { const res = await apiRequest("POST", path, body); toast({ title: done ? done(await res.json().catch(() => null)) : label }); refresh(); return true; }
    catch (e) { toast({ title: `${label} failed`, description: errMsg(e), variant: "destructive" }); if (staleOffer(e)) refresh(); return false; }
    finally { setBusy(null); }
  };
  // Must Fix 11: a comment that fails keeps its words in the box and says why.
  const post = async () => {
    const text = comment.trim();
    if (!text || !t || busy) return;
    setBusy("comment"); setCommentErr(null);
    try { await apiRequest("POST", `/api/hosted/trades/${t.id}/comment`, { text }); setComment(""); refresh(); }
    catch (e) { setCommentErr(errMsg(e)); }
    finally { setBusy(null); }
  };
  const shareUrl = typeof window !== "undefined" && data?.url ? `${window.location.origin}${data.url}` : "";
  const copy = async () => { try { await navigator.clipboard.writeText(shareUrl); setCopied(true); } catch { toast({ title: "Copy the address bar instead" }); } };

  // ── facts ── (shared/hosted/tradeFlowPage.ts, which the app's trade page reads too)
  const window_ = list.data?.window ?? null;
  const pf = data ? tradePageFacts({ page: data, preview: preview.data, view, me, settings: ctx.settings, seasonYear: ctx.seasonYear, window: window_, signals: true }) : null;
  const capSeason: number | null = pf?.capSeason ?? null;
  const capUnit: string = pf?.capUnit ?? "$";
  const checks: TradeCheck[] = pf?.checks ?? [];
  const extraChecks: TradeCheck[] = pf?.extraChecks ?? [];
  // The engine's blockers (trade-respec/engine) hold Accept and Counter up front; the other checks hold Accept.
  const engineBlocked = pf?.engineBlocked ?? false;
  const blocked = pf?.blocked ?? false;

  const assets: any[] = t?.assets ?? [];
  const otherTeam = view && view.others.length === 1 ? (teamsById.get(view.others[0]) ?? { id: view.others[0], name: fname(view.others[0]) }) : null;
  const offerDrops: OfferDrop[] = assets.filter((a) => a.kind === "drop").map((a) => ({ franchiseId: a.from, teamName: fname(a.from), playerName: deal?.teams.flatMap((s) => s.drops).find((d) => d.playerId === a.playerId)?.label ?? "a player" }));
  const lastSaid: TradeMessage | null = [...((data?.thread ?? []) as TradeMessage[])].reverse().find((m) => m.by !== me && m.by !== "system" && !!m.text) ?? null;
  const counterId = facts && facts.status === "countered" ? counterIdOf(facts, list.data?.trades) : null;
  const counterTrade = counterId ? (list.data?.trades ?? []).find((x: any) => x.id === counterId) : null;
  const playerName = (id: string) => list.data?.playersById?.[id]?.name ?? deal?.teams.flatMap((s) => [...s.gets, ...s.drops]).find((a) => a.playerId === id)?.label ?? "a player";
  const counterLine = counterTrade && facts ? counterChangeLine(facts.assets, factsFromList(counterTrade).assets, me, playerName) : null;
  const newOffer = () => setTable(tableInit({ me, assets: assets.filter((a) => a.kind !== "drop") }));
  const goCounter = (id: string) => { if (onOpenTrade) onOpenTrade(id); };
  // A three- or four-team counter has no one team to name: the builder opens on the offer as it stands.
  const startCounter = () => { if (otherTeam) setCountering(true); else if (t) setTable(tableInit({ counterOf: t.id, me, assets, thread: data?.thread ?? [] })); };

  // ── the moves ──
  type Btn = { key: string; label: string; cls: string; run: () => void; disabled?: boolean; testid?: string };
  const pairs: { label: string | null; btns: Btn[] }[] = [];
  const big: Btn[] = [];
  if (view && t) {
    const s = view.state;
    if (s === "waitingOnYou") {
      if (can.accept) big.push({ key: "accept", label: "Accept Trade", cls: "tx-bigbtn", run: () => setAccepting(true), disabled: blocked || !!busy, testid: "move-accept" });
      if (can.counter) big.push({ key: "counter", label: "Counter", cls: "tx-bigbtn tx-bigbtn-navy", run: startCounter, disabled: engineBlocked || !!busy, testid: "move-counter" });
      if (can.decline) big.push({ key: "decline", label: "Decline", cls: "tx-bigbtn tx-btn-decline", run: () => setAsking("decline"), disabled: !!busy, testid: "move-decline" });
    }
    const own: Btn[] = [];
    if (can.withdraw) own.push({ key: "withdraw", label: "Withdraw Offer", cls: "tx-btn tx-btn-ghost", run: () => setAsking("withdraw"), testid: "move-withdraw" });
    const pm = pageMoves(view, { id: counterId, mine: !!counterTrade && counterTrade.proposerFranchiseId === me });
    if (pm.seeCounter && counterId) own.push({ key: "see", label: pm.seeCounter, cls: "tx-btn", run: () => goCounter(counterId), testid: "move-see-counter" });
    if (pm.report && openReport) own.push({ key: "report", label: "Trade Report ›", cls: "tx-btn", run: () => { onClose(); openReport(t.id); } });
    if (pm.share) own.push({ key: "share", label: copied ? "Link Copied" : "Share", cls: "tx-btn tx-btn-ghost", run: () => { setTab("share"); void copy(); } });
    if (pm.newOffer) own.push({ key: "new", label: "Make a New Offer", cls: "tx-btn tx-btn-outline", run: newOffer });
    if (own.length) pairs.push({ label: null, btns: own });
    // Should Fix 11: a voter's pair and the commissioner's pair never look alike.
    if (can.vote) pairs.push({ label: "Your Vote", btns: [
      { key: "vote-approve", label: "Vote to Approve", cls: `tx-btn ${data.review?.myVote === "approve" ? "" : "tx-btn-outline"}`, run: () => void act(`/api/hosted/trades/${t.id}/vote`, { vote: "approve" }, "Vote recorded"), disabled: !!busy, testid: "vote-approve" },
      { key: "vote-veto", label: "Vote to Veto", cls: `tx-btn ${data.review?.myVote === "veto" ? "tx-bigbtn-red" : "tx-btn-ghost tx-btn-red"}`, run: () => void act(`/api/hosted/trades/${t.id}/vote`, { vote: "veto" }, "Vote recorded"), disabled: !!busy, testid: "vote-veto" },
    ] });
    const commish: Btn[] = [];
    if (can.resolve) commish.push({ key: "resolve", label: data.blocked ? "Retry" : "Approve Now", cls: "tx-btn tx-btn-navy", run: () => void act(`/api/hosted/trades/${t.id}/resolve`, { action: "approve" }, data.blocked ? "Retry" : "Approve", (r) => resolveToast(r, !!data.blocked)), disabled: !!busy, testid: "commish-approve" });
    if (can.veto) commish.push({ key: "veto", label: "Veto…", cls: "tx-btn tx-btn-outline-navy", run: () => setAsking("veto"), disabled: !!busy, testid: "commish-veto" });
    if (can.edit) commish.push({ key: "edit", label: "Edit Offer", cls: "tx-btn tx-btn-ghost", run: () => setTable(tableInit({ editOf: t.id, me, assets, commissioner: !view.party })) });
    if (can.reverse && data.txId) commish.push({ key: "reverse", label: "Reverse…", cls: "tx-btn tx-btn-outline-navy", run: () => setReversing(true) });
    if (commish.length) pairs.push({ label: ctx.isCommissioner ? "Commissioner" : null, btns: commish });
    if (can.flag) pairs.push({ label: null, btns: [{ key: "flag", label: FLAG_BUTTON, cls: "tx-btn tx-btn-ghost tx-btn-sm", run: () => setAsking("flag") }] });
  }
  const started = useRef(false);
  const ready = !!start && !!view && !preview.isLoading && !list.isLoading;
  useEffect(() => {
    if (!ready || started.current) return;
    started.current = true;
    const move = [...big, ...pairs.flatMap((p) => p.btns)].find((b) => b.key === start);
    if (move && !move.disabled) move.run();
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps
  const note = view && facts ? (view.state === "waitingOnYou" ? acceptNote(ctx.settings, (data?.teams ?? []).filter((x: any) => x.id !== me && !x.accepted).map((x: any) => x.name)) : view.state === "countered" ? counterLine : stateNote(view, facts, { me, name: fname, settings: ctx.settings, nowMs })) : null;
  const hasMoves = big.length > 0 || pairs.length > 0;

  // ── pieces ──
  const factTiles = (phone: boolean) => {
    const tiles = pf?.tiles(phone) ?? [];
    if (!tiles.length) return null;
    return <div className={phone ? "tx-ptiles" : "tx-facts"} data-testid="trade-facts">{tiles.map((x) => <FactTile key={x.key} k={x.k} v={x.v} s={x.s} tone={x.tone} />)}</div>;
  };

  const thread = (
    <div data-testid="trade-thread">
      {((data?.thread ?? []) as TradeMessage[]).map((m, i) => {
        // The engine marks a commissioner's message (TradeMessage.byCommissioner), whichever team id it carries.
        const name = threadAuthor(m, fname);
        const who = m.by === me ? "You" : name;
        const event = threadEvent(m, me, fname);
        return (
          <div key={i}>
            {event && <div className="tx-event">{event} · {etShort(m.at)}</div>}
            {m.text && m.by !== "system" && (
              <div className="tx-msg"><TeamAva team={teamsById.get(m.by)} name={name} /><div><div><span className="tx-msg-who">{who}</span><span className="tx-msg-when">{etShort(m.at)}</span></div><div style={{ marginTop: 2 }}>{m.text}</div></div></div>
            )}
          </div>
        );
      })}
      {!(data?.thread ?? []).length && <div className="tx-event">No messages yet.</div>}
      {commentOpen(data) && (
        <>
          <form className="tx-input" onSubmit={(e) => { e.preventDefault(); void post(); }}>
            <label htmlFor="tx-say" style={{ position: "absolute", left: -9999 }}>Message</label>
            <input id="tx-say" className="tx-field" placeholder={`Say something to ${otherTeam?.name ?? "the other side"}`} value={comment} onChange={(e) => { setComment(e.target.value); setCommentErr(null); }} maxLength={500} data-testid="comment-input" />
            <button type="submit" className="tx-btn tx-btn-sm" disabled={!comment.trim() || !!busy} data-testid="comment-post">Post</button>
          </form>
          {commentErr && <div className="tx-err" role="alert">{commentErr}</div>}
        </>
      )}
    </div>
  );

  const moves = (phone: boolean) => (
    <>
      {(big.length > 0 && !phone) || pairs.length > 0 || note ? (
        <div className="tx-move">
          {!phone && big.map((b) => <button key={b.key} type="button" className={b.cls} onClick={b.run} disabled={b.disabled} data-testid={b.testid}>{b.label}</button>)}
          {pairs.map((p, i) => (
            <div key={i} className="tx-pair">{p.label && <span className="tx-label">{p.label}</span>}{p.btns.map((b) => <button key={b.key} type="button" className={b.cls} onClick={b.run} disabled={b.disabled} data-testid={b.testid}>{b.label}</button>)}</div>
          ))}
          {note && !(phone && view?.state === "waitingOnYou") && <p className="tx-move-note" style={{ margin: "4px 0 0" }}>{note}</p>}
        </div>
      ) : null}
      {(checks.length > 0 || extraChecks.length > 0) && <div className="tx-checks">{[...extraChecks, ...checks].map((c, i) => <CheckRow key={i} {...c} />)}</div>}
    </>
  );

  const details = deal && (
    <div className="tx-panel">
      <div className="tx-tabs" role="tablist">
        {([["players", "Players"], ["cap", "Salary and Cap"], ["share", "Share"]] as [Tab, string][]).map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={`tx-tab${tab === k ? " is-active" : ""}`} onClick={() => setTab(k)}>{label}</button>)}
      </div>
      {tab === "players" && (
        <table className="tx-t">
          <thead><tr><th scope="col" style={{ width: "24%" }}>Player</th><th scope="col" className="is-left" style={{ width: "16%" }}>Goes To</th><th scope="col" style={{ width: "8%" }}>Salary</th><th scope="col" style={{ width: "11%" }}>Contract</th><th scope="col" className="is-left" style={{ width: "32%" }}>{deal.seasons.earned} Line</th><th scope="col" style={{ width: "9%" }}>Status</th></tr></thead>
          <tbody>
            {sidesOf(deal, me).flatMap((s) => s.gets.map((a, k) => (
              <tr key={`${s.franchiseId}:${a.playerId ?? a.pickId ?? k}`}>
                <td style={{ whiteSpace: "nowrap" }}><span className="tx-pname">{a.label}</span> {a.team && <TeamBadge team={a.team} />} {a.kind === "player" ? posList(a.positions ?? []).join(", ") : a.detail ?? ""}</td>
                <td className="is-left">{s.name}</td>
                <td>{a.contract ? fmtMoney(a.contract.salary) : "-"}</td>
                <td>{a.contract?.years ?? "-"}</td>
                <td className="is-left">{(statLine(a, deal) ?? "").replace(/^\d{4}: /, "") || "-"}</td>
                <td>{a.kind === "player" ? rosterSpot(a) : "-"}</td>
              </tr>
            )))}
          </tbody>
        </table>
      )}
      {tab === "cap" && (
        <table className="tx-t">
          <thead><tr><th scope="col">Team</th><th scope="col">Salary In</th><th scope="col">Salary Out</th>{capSeason != null && <th scope="col">{capSeason} Cap Room</th>}<th scope="col">Active Roster</th></tr></thead>
          <tbody>
            {sidesOf(deal, me).map((s) => {
              const cr = (data?.blocks?.cap?.teams ?? []).find((r: any) => r.franchiseId === s.franchiseId);
              const rr = (preview.data?.rosters ?? []).find((r: any) => r.franchiseId === s.franchiseId);
              return (
                <tr key={s.franchiseId}>
                  <td><b>{s.name}</b></td>
                  <td>{fmtMoney(salaryOf(s.gets) ?? 0)}</td>
                  <td>{fmtMoney(salaryOf(s.sends) ?? 0)}</td>
                  {capSeason != null && <td>{cr ? `${capRoomText(cr.before[0], capUnit)} → ${capRoomText(cr.after[0], capUnit)}` : "-"}</td>}
                  <td>{rr && open ? `${rr.active} → ${rr.after} of ${rr.max}` : "-"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {tab === "share" && t && (
        <div style={{ padding: "14px 20px" }}>
          <ShareCardPreview href={`/api/hosted/leagues/${ctx.leagueId}/fun/card.png?trade=${t.id}`} alt="Trade card"><button type="button" className="tx-btn tx-btn-sm tx-btn-ghost" onClick={() => void copy()}>{copied ? "Link Copied" : "Copy Link"}</button></ShareCardPreview>
        </div>
      )}
      {HAS_TRADE_CALCULATOR && <div className="tx-panel-foot"><a className="tx-calc" href={calculatorHref(assets, me)} style={{ marginLeft: "auto" }} data-testid="calc-link">{CALCULATOR_LABEL}</a></div>}
    </div>
  );

  const loadingLine = isLoading ? <div className="tx-move-note" style={{ padding: 20 }}>Loading the trade.</div> : null;
  const errorLine = error ? <div style={{ padding: 20, fontSize: 13, color: "hsl(var(--destructive))" }}>{errMsg(error)} <button type="button" className="tx-link" onClick={() => refetch()}>Try Again</button></div> : null;

  const layers = (
    <>
      {accepting && t && <AcceptSheet ctx={ctx} tradeId={t.id} assets={assets} acceptances={t.acceptances ?? []} dropsNeeded={data?.dropsNeeded} deal={deal} phone={!wide} onClose={() => setAccepting(false)} onDone={() => { setAccepting(false); refresh(); }} />}
      {countering && t && otherTeam && <TradeCounterSheet other={otherTeam} said={lastSaid} drops={offerDrops} offerHours={offerExpiryHours(ctx.settings)} onClose={() => setCountering(false)} onOpen={(keepDrops) => { setCountering(false); setTable(tableInit({ counterOf: t.id, me, assets, thread: data.thread ?? [], keepDrops })); }} />}
      {asking && t && <TradeReasonSheet {...reasonCopyFor(asking, { byCommissioner: !!t.byCommissioner, otherTeam: view?.proposerName && asking === "decline" ? view.proposerName : null })} tone={asking === "flag" ? "navy" : "red"} onCounter={asking === "decline" && can.counter ? () => { setAsking(null); startCounter(); } : undefined} onConfirm={(text) => act(`/api/hosted/trades/${t.id}/${REASON_PATH[asking]}`, reasonBody(asking, text), REASON_COPY[asking].done).then((ok) => { if (ok) setAsking(null); })} onClose={() => setAsking(null)}>{deal ? <DealMini deal={deal} teams={ctx.franchises} me={me} /> : null}</TradeReasonSheet>}
      {/* TRADE-4, TRADE-5: the ledger's Reverse, from the trade itself, with a reason for the league chat. */}
      {reversing && t && data?.txId && <TradeReasonSheet {...REVERSE_COPY} onConfirm={(reason) => act(`/api/hosted/leagues/${ctx.leagueId}/transactions/${data.txId}/reverse`, { reason }, REVERSE_COPY.done).then((ok) => { if (ok) setReversing(false); })} onClose={() => setReversing(false)}>{deal ? <DealMini deal={deal} teams={ctx.franchises} me={me} /> : null}</TradeReasonSheet>}
      {table && <TradeTable ctx={ctx} init={table} picks={picks.data?.picks ?? []} onClose={() => { const wasCounter = !!table.counterOf; setTable(null); if (wasCounter) setAfterCounter(true); refresh(); qc.invalidateQueries({ queryKey: [listKey] }); }} />}
    </>
  );

  // ── phone ──
  if (!wide) {
    const answer = view?.state === "waitingOnYou" && big.length > 0;
    const barText = barTitle(view);
    return (
      <div ref={panel} className="txf tx-phonepage" role="dialog" aria-modal="true" aria-label={view?.title ?? "Trade"} data-testid="trade-page">
        <div className="tx-titlebar"><button type="button" data-sheet-close className="tx-x" aria-label="Back to the Trade Market" onClick={onClose}>‹</button><div className="tx-titlebar-title">{barText}</div><button type="button" className="tx-titlebar-ghost" onClick={() => void copy()}>{copied ? "Copied" : "Share"}</button></div>
        <div className="tx-phone-scroll">
          {loadingLine}{errorLine}
          {view && t && (
            <>
              <div style={{ padding: "12px 14px 4px" }}>
                <StatusChip {...view.chip} />
                <h1 className="tx-title" style={{ margin: "8px 0 0", fontSize: 28 }}>{view.phoneTitle}</h1>
                <MetaLine runs={view.phoneMeta} className="tx-meta" />
              </div>
              <Tracker steps={view.phoneSteps} phone />
              {deal && <DealCard deal={deal} teams={ctx.franchises} me={me} phone />}
              <div style={{ height: 0 }} />
              {factTiles(true)}
              {HAS_TRADE_CALCULATOR && <div style={{ padding: "0 14px 14px" }}><a className="tx-calc" href={calculatorHref(assets, me)} data-testid="calc-link">{CALCULATOR_LABEL}</a></div>}
              {(hasMoves || checks.length > 0 || extraChecks.length > 0) && <div style={{ borderTop: "1px solid hsl(var(--border))" }}>{moves(true)}</div>}
              <div style={{ borderTop: "1px solid hsl(var(--border))" }}><div className="tx-panel-head" style={{ minHeight: 40, borderBottom: "1px solid hsl(var(--border) / .7)" }}><h2 className="tx-panel-title" style={{ padding: "10px 0", fontSize: 19 }}>Talk It Over</h2></div>{thread}</div>
            </>
          )}
        </div>
        {answer && (
          <>
            <div className="tx-phonenote">{acceptBarNote(ctx.settings)}</div>
            <div className="tx-actionbar" data-testid="answer-bar">
              {can.decline && <button type="button" className="tx-bigbtn tx-btn-decline" onClick={() => setAsking("decline")} disabled={!!busy}>Decline</button>}
              {can.counter && <button type="button" className="tx-bigbtn tx-bigbtn-navy" onClick={startCounter} disabled={engineBlocked || !!busy}>Counter</button>}
              {can.accept && <button type="button" className="tx-bigbtn" onClick={() => setAccepting(true)} disabled={blocked || !!busy} data-testid="bar-accept">Accept</button>}
            </div>
          </>
        )}
        {layers}
      </div>
    );
  }

  // ── desktop ──
  return (
    <div ref={panel} className="txf tx-page" role="dialog" aria-modal="true" aria-label={view?.title ?? "Trade"} data-testid="trade-page">
      <div className="tx-wrap">
        <button type="button" data-sheet-close className="tx-crumb" onClick={onClose}>‹ Trade Market</button>
        {loadingLine}{errorLine}
        {view && t && (
          <div className="tx-grid">
            <div className="tx-col">
              <div className="tx-panel">
                <div className="tx-head">
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}><h1 className="tx-title">{view.title}</h1><StatusChip {...view.chip} /></div>
                    <MetaLine runs={view.meta} />
                  </div>
                </div>
                <Tracker steps={view.steps} />
                {deal && <DealCard deal={deal} teams={ctx.franchises} me={me} />}
                {factTiles(false) ?? <div style={{ height: 12 }} />}
              </div>
              {details}
            </div>
            <div className="tx-col">
              <div className="tx-panel" data-testid="your-move">
                <div className="tx-panel-head"><h2 className="tx-panel-title">{hasMoves ? "Your Move" : "Where It Stands"}</h2></div>
                {moves(false)}
              </div>
              <div className="tx-panel">
                <div className="tx-panel-head"><h2 className="tx-panel-title">Talk It Over</h2></div>
                {thread}
              </div>
            </div>
          </div>
        )}
      </div>
      {layers}
    </div>
  );
}
