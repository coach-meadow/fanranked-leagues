/**
 * Spec block `smallscreens`: the League screens that are one short list (Dues, Members, Draft Picks, Who Is Hot, News
 * and Injuries), each in the spec's vocabulary: tiles, the team row (name, manager under it, a tag), the standard player
 * row with the news on its detail line, a segmented control for the two scopes, and quiet one-line empty states.
 *
 * Every read is today's key (L/dues, L/dues/payouts, L/prizes, L/picks/values, L/picks/conditions,
 * L/keeper-outlook?view=picks, L/fun/hot, L/fun/news?mine=); every write is today's route. The commissioner's tools
 * a row cannot hold (dues amounts and part payments, the team count, league emails, multiple teams) open today's
 * panels, drawn outside the kit's scope (CODEMAP section 4).
 */
import "../moves/moves.css";
import "./small.css";
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { duesHeldTag, duesOrder, howToPayLine, payButtonLabel, type DuesCollection } from "@shared/hosted/duesCollection";
import { PAYOUTS_HEADING } from "@shared/hosted/payouts";
import { memberHealth, seatActions, keeperChipOf, type SeatActionKey } from "@shared/hosted/membersRows";
import { noPicksNote, orderNote as orderNoteOf, pickCardOrder, pickIsKept, pickNumber, pickValueOf, pickValueTotalLabel, pickValueTotals, shownRounds, type PickCell, type SeasonBoard } from "@shared/hosted/pickBoard";
import { PENDING_CONDITIONS_TITLE, pendingConditionRest } from "@shared/hosted/pickConditions";
import { keeperOutlookKind } from "@shared/hosted/keeperOutlook";
import type { PicksKeeperPayload } from "@shared/hosted/keeperBoards";
import { coManagersLine } from "@shared/hosted/coManagers";
import { DuesPanel, startDuesCheckout } from "../../../fun/DuesPanel";
import { PrizesPanel } from "../../../fun/PrizesPanel";
import { usePickSettle, usePicksView } from "../../../fun/PicksBoard";
import { LEAGUE_EMAILS_OFF_HINT, MULTI_TEAM_HINT, MembersPanel, useMembershipSettings, useRemoveTeamlessCo, useSeatActions, useSendClaimLink, type TeamlessCo } from "../../../fun/MembersPanel";
import { TEAMLESS_CO_COPY } from "@shared/hosted/commissioners";
import { leagueTeamRange } from "@shared/hosted/guillotine";
import { posList, fmtStat } from "../../../fun/AppShell";
import { catLabel } from "../../../fun/rosterRow";
import { useLeagueScoring } from "../../../fun/leagueScoring";
import { timeAgo } from "@/components/player/shared";
import { Button, HostedCard, HostedPlayerRow, HostedRoot, Kpis, QuietLine, SectionHead, Seg, TeamName, usd, val } from "../../primitives/HostedKit";
import { HostedSheet } from "../../shell/HostedSheet";
import { useHostedBar } from "../../shell/barContext";
import type { HostedScreenCtx, HostedScreenProps } from "../../types";
import { MoreRow, SwitchRow, ageText } from "../h4parts";
import { duesEachLine, duesTag, duesTiles, newsClub, newsDay, newsHeadline, newsPositions, payoutsMeta, potShare } from "../h4words";
import { clsx as cx } from "clsx";
import { useSiteEmails } from "../../../fun/PushSettings";

const L = (ctx: HostedScreenCtx) => `/api/hosted/leagues/${ctx.leagueId}`;

/** A quiet line in a card, the spec's empty state. */
function Quiet({ children }: { children: ReactNode }) {
  return <HostedCard><QuietLine>{children}</QuietLine></HostedCard>;
}

export function SmallScreen({ ctx, today }: HostedScreenProps) {
  switch (ctx.place.leaguePage) {
    case "dues": return <DuesScreen ctx={ctx} />;
    case "members": return <MembersScreen ctx={ctx} />;
    case "picks": return <PicksScreen ctx={ctx} />;
    case "hot": return <HotScreen ctx={ctx} />;
    case "news": return <NewsScreen ctx={ctx} />;
    default: return <>{today}</>;
  }
}

/** The manager line under a team's name: You, the manager, Open Team, or Frank's house team. */
function managerOf(f: any, mine: string | null): string {
  if (f.id === mine) return "You";
  if (f.house) return "Frank drafts this team";
  if (f.open || (!f.manager && f.userId === null)) return "Open Team";
  return f.manager ?? "Manager";
}

/* ---------- Dues ---------- */

function DuesScreen({ ctx }: { ctx: HostedScreenCtx }) {
  const pctx = ctx.d.ctx;
  const { data, isLoading } = useQuery<any>({ queryKey: [`${L(ctx)}/dues`] });
  const { data: pay } = useQuery<any>({ queryKey: [`${L(ctx)}/dues/payouts`] });
  const prizes = useQuery<any>({ queryKey: [`${L(ctx)}/prizes`] });
  const [manage, setManage] = useState(false);
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  // Pay by card: DuesPanel's checkout.
  const checkout = () => startDuesCheckout(ctx.leagueId, toast, setBusy);
  const rows: any[] = data?.rows ?? [];
  const showPrizes = (prizes.data?.prizes ?? []).length > 0 || ctx.isCommissioner;
  // The commissioner's dues tools (opening a season, amounts, part payments, waive, refund, reminders) are today's panel.
  if (ctx.isCommissioner && (manage || (data && rows.length === 0))) {
    return (
      <>
        {data && rows.length > 0 && <HostedRoot><div className="pad" style={{ paddingTop: 10 }}><Button variant="out" full onClick={() => setManage(false)}>Done Managing Dues</Button></div></HostedRoot>}
        <div className="bg-background pb-4"><DuesPanel ctx={pctx} compact /></div>
      </>
    );
  }
  if (isLoading || !data) return <HostedRoot><div className="body" style={{ paddingTop: 10 }}><Quiet>Loading dues.</Quiet></div></HostedRoot>;
  const collection: DuesCollection | null = data.collection ?? null;
  const mine = rows.find((r) => r.franchiseId === ctx.myFranchiseId) ?? null;
  const fr = (id: string) => ctx.franchises.find((f: any) => f.id === id);
  const partner = collection?.mode === "partner";
  return (
    <>
      <HostedRoot>
        <div className="body">
          {rows.length === 0 ? (
            <div style={{ paddingTop: 10 }}><Quiet>No dues opened for {pctx?.seasonYear ?? ctx.league?.seasonYear}.</Quiet></div>
          ) : (
            <>
              <Kpis items={duesTiles(data, mine)} n={mine ? 3 : 2} />
              {mine && mine.status === "pending" && !(Number(mine.paidAmount) > 0) && (
                <div className="pad" style={{ paddingTop: 10 }}>
                  {partner && collection
                    ? collection.partnerUrl
                      ? <a className="btn full" href={collection.partnerUrl} target="_blank" rel="noopener noreferrer">{payButtonLabel(collection)}</a>
                      : <div className="onl" style={{ padding: 0 }}>{howToPayLine(collection)}</div>
                    : data.cardPayments ? <Button full onClick={() => void checkout()} disabled={busy}>Pay by Card</Button>
                    : <div className="onl" style={{ padding: 0 }}>Pay the commissioner directly.</div>}
                </div>
              )}
              <SectionHead title="Teams" level={3} meta={duesEachLine(rows)} />
              <HostedCard>
                {duesOrder(rows.map((r) => ({ r, f: fr(r.franchiseId) ?? { id: r.franchiseId, name: "Team" }, status: r.status as string, name: fr(r.franchiseId)?.name ?? "Team", mine: r.franchiseId === ctx.myFranchiseId }))).map(({ r, f }) => {
                  const tag = duesTag(r);
                  return (
                    <div key={r.id} className={cx("trow", r.franchiseId === ctx.myFranchiseId && "me")} style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>
                      <TeamName name={f.name} manager={managerOf(f, ctx.myFranchiseId)} />
                      <span className={cx("tag", tag.tone)}>{tag.label}</span>
                    </div>
                  );
                })}
                {ctx.isCommissioner && <MoreRow onClick={() => setManage(true)}>Manage Dues</MoreRow>}
              </HostedCard>
            </>
          )}
          {pay && pay.rules?.length > 0 && (
            <>
              <SectionHead title={PAYOUTS_HEADING} level={3} meta={payoutsMeta(pay)} />
              <HostedCard>
                {pay.lines.map((l: any) => (
                  <div key={l.label} className="trow" style={{ gridTemplateColumns: "40px minmax(0,1fr) auto" }}>
                    <span className="trk" style={{ fontSize: 18 }}>{l.label}</span>
                    <span className="tn"><b>{l.name ?? "Open"}</b><span>{potShare(l.pct)}</span></span>
                    <span className="tbig">{usd(l.amount)}</span>
                  </div>
                ))}
              </HostedCard>
              {collection && duesHeldTag(collection) && <div className="onl">{duesHeldTag(collection)} until payout.</div>}
            </>
          )}
        </div>
      </HostedRoot>
      {showPrizes && <div className="bg-background pb-4"><PrizesPanel ctx={pctx} compact /></div>}
    </>
  );
}

/* ---------- Members ---------- */

function MembersScreen({ ctx }: { ctx: HostedScreenCtx }) {
  const meta = ctx.meta ?? {};
  const franchises: any[] = ctx.franchises ?? [];
  const commish: string | null = meta.commissionerUserId ?? null;
  const cos: string[] = meta.coCommissioners ?? [];
  const { unassign, remove, co, stepDown, transfer } = useSeatActions(ctx.leagueId, "dynasty");
  const sendLink = useSendClaimLink(ctx.league?.name);
  const { toggleEmailOff, toggleMulti } = useMembershipSettings(ctx.leagueId, "dynasty");
  const emails = useSiteEmails();
  const removeCo = useRemoveTeamlessCo(ctx.leagueId, "dynasty");
  const teamless: TeamlessCo[] = meta.teamlessCoCommissioners ?? [];
  const [menu, setMenu] = useState<any | null>(null);
  const keeperStatus = meta.keeperStatus ?? null;
  const health = memberHealth(franchises, !!keeperStatus);
  const role = (f: any) => (f.userId && f.userId === commish ? "Commissioner" : f.userId && cos.includes(f.userId) ? "Co-Commissioner" : null);
  // The commissioner's line adds when the manager was last on and whether keepers are in (today's seat card).
  const sub = (f: any) => {
    const parts = [managerOf(f, ctx.myFranchiseId), coManagersLine(f.coManagers)];
    if (ctx.isCommissioner && f.userId) {
      parts.push(f.lastActiveAt ? `Active ${timeAgo(f.lastActiveAt)}` : f.lastActiveAt === null ? "Not active yet" : null);
    }
    // KE1: an open team that holds players shows its keepers too; the commissioner saves for it.
    if (ctx.isCommissioner && keeperStatus && (f.userId || f.holdsPlayers)) parts.push(keeperChipOf(f).phrase);
    return parts.filter(Boolean).join(" · ");
  };
  const items = menu ? seatActions({ seatUserId: menu.userId, viewerUserId: menu.userId === meta.userId ? menu.userId : null, commissionerUserId: commish, coCommissioners: cos, isOwner: !!meta.isOwner }) : [];
  const seat = menu ? { id: menu.id, name: menu.name, userId: menu.userId } : null;
  const runs: Record<SeatActionKey, () => unknown> = {
    makeCommissioner: () => seat && transfer(seat), coCommissioner: () => seat && co(seat, !cos.includes(seat.userId)), stepDown: () => stepDown(),
    openTeam: () => seat && unassign(seat), remove: () => seat && remove(seat),
  };
  return (
    <>
      <HostedRoot>
        <div className="body">
          {ctx.isCommissioner && <Kpis items={[{ value: `${health.claimed} of ${health.total}`, label: "Teams Claimed" }, { value: String(health.active), label: "Active This Week" }, { value: String(health.open), label: "Open" }]} n={3} />}
          <SectionHead title="Teams" level={3} meta={`${franchises.length} Teams`} />
          <HostedCard>
            {franchises.map((f) => {
              const r = role(f);
              const manage = ctx.isCommissioner && f.userId && f.userId !== commish;
              const link = ctx.isCommissioner && f.open && f.claimToken;
              return (
                <div key={f.id} className={cx("trow", f.id === ctx.myFranchiseId && "me")} style={{ gridTemplateColumns: `minmax(0,1fr) auto${manage || link ? " auto" : ""}` }}>
                  <TeamName name={f.name} manager={sub(f)} />
                  {r ? <span className="tag n">{r}</span> : <span />}
                  {manage && <button type="button" className="btn out sm hsm-act" onClick={() => setMenu(f)} aria-label={`Manage ${f.name}`}>Manage</button>}
                  {link && <button type="button" className="btn out sm hsm-act" onClick={() => void sendLink(f)}>Send Link</button>}
                </div>
              );
            })}
          </HostedCard>
          {ctx.isCommissioner && teamless.length > 0 && (
            <>
              <SectionHead title={TEAMLESS_CO_COPY.heading} level={3} />
              <HostedCard>
                {teamless.map((t) => (
                  <div key={t.userId} className="trow" style={{ gridTemplateColumns: `minmax(0,1fr) auto${meta.isOwner ? " auto" : ""}` }}>
                    <TeamName name={t.name} manager="No team in this league" />
                    <span className="tag n">Co-Commissioner</span>
                    {meta.isOwner && <button type="button" className="btn out sm hsm-act" onClick={() => removeCo(t.userId)} aria-label={`${TEAMLESS_CO_COPY.remove}: ${t.name}`}>Remove</button>}
                  </div>
                ))}
              </HostedCard>
              <div className="onl">{TEAMLESS_CO_COPY.note}</div>
            </>
          )}
          {ctx.isCommissioner && (
            <>
              <SectionHead title="Member Settings" level={3} />
              <HostedCard>
                {emails && <SwitchRow label="League Emails Off" hint={LEAGUE_EMAILS_OFF_HINT} on={meta.membership?.emailOff === true} onChange={(v) => toggleEmailOff(v)} />}
                <SwitchRow label="Multiple Teams per Manager" hint={MULTI_TEAM_HINT} on={!!meta.multiTeam} onChange={(v) => toggleMulti(v)} />
              </HostedCard>
            </>
          )}
          {!ctx.isCommissioner && <div className="onl">{health.open > 0 ? `${health.open} open ${health.open === 1 ? "team" : "teams"}. ` : ""}The commissioner manages the seats.</div>}
        </div>
      </HostedRoot>
      {/* The rest of the commissioner's member tools (team count in setup, assigning an open team when one manager may
          run several) are today's panel; its switches are drawn above. */}
      {ctx.isCommissioner && (
        <div className="bg-background pb-4">
          <MembersPanel leagueId={ctx.leagueId} kind="dynasty" franchises={franchises} commissionerUserId={meta.commissionerUserId} coCommissioners={cos} teamlessCo={meta.teamlessCoCommissioners} isOwner={!!meta.isOwner}
            state={ctx.league?.state} teamCount={franchises.length} teamRange={leagueTeamRange({ ...ctx.league, teamCount: franchises.length })} userId={meta.userId ?? null} multiTeam={!!meta.multiTeam}
            keeperStatus={keeperStatus} compact settingsOnly multiSwitchElsewhere />
        </div>
      )}
      {menu && (
        <HostedRoot className="hp-layer">
          <HostedSheet title={`Manage ${menu.name}`} onClose={() => setMenu(null)}>
            <div className="card">
              {items.map((it) => (
                <button key={it.key} type="button" className={cx("lrow", "nodot", it.danger && "hsm-danger")} onClick={() => { setMenu(null); runs[it.key](); }}>
                  <span>{it.label}</span><span />
                </button>
              ))}
            </div>
          </HostedSheet>
        </HostedRoot>
      )}
    </>
  );
}

/* ---------- Draft Picks ---------- */

function PicksScreen({ ctx }: { ctx: HostedScreenCtx }) {
  const roundValues = keeperOutlookKind(ctx.league) === "pick";
  const { data, isLoading } = useQuery<any>({ queryKey: [`${L(ctx)}/picks/values`], staleTime: 5 * 60_000 });
  const kq = useQuery<PicksKeeperPayload>({ queryKey: [`${L(ctx)}/keeper-outlook?view=picks`], enabled: roundValues, staleTime: 5 * 60_000 });
  const conds = useQuery<any>({ queryKey: [`${L(ctx)}/picks/conditions`], staleTime: 60_000 });
  // Today's view choice (kept per browser and league) and the commissioner's settle, both PicksBoard's.
  const [view, setView] = usePicksView(ctx.leagueId);
  const [seasonPick, setSeasonPick] = useState<number | null>(null);
  const settle = usePickSettle(ctx.leagueId);
  if (isLoading || !data) return <HostedRoot><div className="body" style={{ paddingTop: 10 }}><Quiet>Loading picks.</Quiet></div></HostedRoot>;
  const frs: any[] = data.franchises?.length ? data.franchises : ctx.franchises;
  const picks: any[] = (data.picks ?? []).filter((p: any) => !p.used);
  const boards: SeasonBoard[] = data.boards ?? [];
  if (picks.length === 0 || boards.length === 0) return <HostedRoot><div className="body" style={{ paddingTop: 10 }}><Quiet>{noPicksNote(data.futurePicks)}</Quiet></div></HostedRoot>;
  const board = boards.find((b) => b.season === seasonPick) ?? boards[0];
  const teams = board.order.length || frs.length;
  const keep = kq.data && kq.data.available ? kq.data : null;
  const marks = keep && keep.season === board.season ? keep.marks : [];
  const kept = (c: PickCell) => pickIsKept(marks, c);
  const rv = (round: number) => keep?.labels[round - 1] ?? null;
  const shown = shownRounds(board, marks.map((m) => m.round));
  const totals = pickValueTotals(picks, board.season);
  const name = (id: string) => frs.find((f) => f.id === id)?.name ?? "A team";
  const noOf = (c: PickCell) => pickNumber(c, teams);
  const from = (c: PickCell) => [c.traded ? `From ${name(c.originalId)}` : "Own pick", rv(c.round)].filter(Boolean).join(" · ");
  const pending = (conds.data?.items ?? []).filter((c: any) => !c.resolved);
  const cardOrder = pickCardOrder(frs, ctx.myFranchiseId);
  // The pick's value on the right (the spec's row), in the words of the team totals; a quiet dash without one.
  const valueOf = (c: PickCell) => pickValueOf(picks, board.season, c.round, c.originalId);
  // The value in the display face with one decimal, as the spec draws a number on the right; the label says what it is.
  const right = (c: PickCell) => { const v = valueOf(c); return <span className="hsm-right">{kept(c) && <span className="tag w">Keeper</span>}<span className="hsm-pv" aria-label={v == null ? "No value" : pickValueTotalLabel(v)}>{v == null ? "-" : v.toFixed(1)}</span></span>; };
  return (
    <HostedRoot>
      <div className="body">
        <div className="pad" style={{ paddingTop: 12, display: "grid", gap: 8 }}>
          <Seg items={[{ id: "board", label: "By Round" }, { id: "team", label: "By Team" }]} active={view} onChange={(id) => setView(id as "board" | "team")} />
          {boards.length > 1 && <Seg items={boards.map((b) => ({ id: String(b.season), label: String(b.season) }))} active={String(board.season)} onChange={(id) => setSeasonPick(Number(id))} />}
        </div>
        <div className="onl">{orderNoteOf(board.orderSource, data.basis, board.orderFrom)}{keep ? ` ${keep.note}` : ""}</div>
        {pending.length > 0 && (
          <>
            <SectionHead title={PENDING_CONDITIONS_TITLE} level={3} />
            <HostedCard>
              {pending.map((c: any, i: number) => (
                <div key={`${c.pickId}:${c.index}:${i}`} className="hsm-cond">
                  <span><b>{c.pick}</b>{pendingConditionRest(c, name)}</span>
                  {ctx.isCommissioner && c.index >= 0 && (
                    <span className="hsm-cond-acts">
                      <button type="button" className="btn out sm" onClick={() => void settle(c.pickId, c.index, "met")}>Landed</button>
                      <button type="button" className="btn out sm" onClick={() => void settle(c.pickId, c.index, "unmet")}>Did Not</button>
                      <button type="button" className="btn gray sm" onClick={() => void settle(c.pickId, c.index, "clear")}>Clear</button>
                    </span>
                  )}
                </div>
              ))}
            </HostedCard>
          </>
        )}
        {view === "board"
          ? Array.from({ length: shown }, (_, i) => i + 1).map((r) => {
            const cells = board.cells.filter((c) => c.round === r).sort((a, b) => a.slot - b.slot);
            const traded = cells.filter((c) => c.traded).length;
            return (
              <div key={r}>
                <SectionHead title={`${board.season} Round ${r}`} level={3} meta={traded ? `${traded} Traded` : "Every Team Holds Its Own"} />
                <HostedCard>
                  {cells.map((c) => (
                    <div key={`${c.round}.${c.slot}`} className={cx("trow", c.ownerId === ctx.myFranchiseId && "me")} style={{ gridTemplateColumns: "40px minmax(0,1fr) auto" }}>
                      <span className="trk">{noOf(c)}</span>
                      <TeamName name={name(c.ownerId)} manager={from(c)} />
                      {right(c)}
                    </div>
                  ))}
                </HostedCard>
              </div>
            );
          })
          : cardOrder.map((f) => {
            const held = board.cells.filter((c) => c.ownerId === f.id && c.round <= shown).sort((a, b) => a.round - b.round || a.slot - b.slot);
            return (
              <div key={f.id}>
                <SectionHead title={f.name} level={3} meta={[`${held.length} Pick${held.length === 1 ? "" : "s"}`, totals.has(f.id) ? pickValueTotalLabel(totals.get(f.id)!) : null].filter(Boolean).join(" · ")} />
                <HostedCard>
                  {held.length === 0 && <QuietLine>No picks in rounds 1 to {shown}.</QuietLine>}
                  {held.map((c) => (
                    <div key={`${c.round}.${c.slot}`} className="trow" style={{ gridTemplateColumns: "40px minmax(0,1fr) auto" }}>
                      <span className="trk">{noOf(c)}</span>
                      <TeamName name={`${board.season} Round ${c.round}`} manager={from(c)} />
                      {right(c)}
                    </div>
                  ))}
                </HostedCard>
              </div>
            );
          })}
        {board.rounds > shown && <div className="onl">Rounds {shown + 1} to {board.rounds}: every team holds its own pick.</div>}
      </div>
    </HostedRoot>
  );
}

/* ---------- Who Is Hot ---------- */

function HotScreen({ ctx }: { ctx: HostedScreenCtx }) {
  // A league's own category names itself (R+RBI's "Runs Plus RBI", never the key R_RBI).
  const sctx = useLeagueScoring();
  const [scope, setScope] = useState<"free" | "rostered">("free");
  const q = useQuery<any>({ queryKey: [`${L(ctx)}/fun/hot`], staleTime: 10 * 60_000 });
  const rows: any[] = (scope === "free" ? q.data?.free : q.data?.rostered) ?? [];
  const hotIn = (r: any) => (r.why?.length ? r.why.map((w: any) => `${catLabel(w.cat, sctx)} ${fmtStat(w.cat, w.value)}`).join(", ") : null);
  return (
    <HostedRoot>
      <div className="body">
        <div className="pad" style={{ paddingTop: 12 }}>
          <Seg items={[{ id: "free", label: "Free Agents" }, { id: "rostered", label: "Rostered" }]} active={scope} onChange={(id) => setScope(id as "free" | "rostered")} />
        </div>
        <SectionHead title="Last Seven Days" level={3} meta="7-Day Score" />
        <HostedCard>
          {q.isLoading && <QuietLine>Loading.</QuietLine>}
          {q.error && <QuietLine>Who Is Hot did not load. Pull down to try again.</QuietLine>}
          {!q.isLoading && !q.error && rows.length === 0 && <QuietLine>Nothing yet. Seven-day lines have not loaded for this season yet.</QuietLine>}
          {rows.map((r) => (
            <HostedPlayerRow key={r.id} name={r.name} playerId={r.id} club={r.team || undefined} pos={posList(r.positions).join(", ")}
              meta={[ageText(r.age), scope === "rostered" ? r.owner : r.dollars != null ? `${val(r.dollars)} Season` : r.rank != null ? `#${r.rank}` : null].filter(Boolean) as string[]}
              right={r.score} detail={hotIn(r) ?? undefined} />
          ))}
        </HostedCard>
        {q.data?.line && <div className="onl">{q.data.line}</div>}
      </div>
    </HostedRoot>
  );
}

/* ---------- News and Injuries ---------- */

const NEWS_STEP = 6;

function NewsScreen({ ctx }: { ctx: HostedScreenCtx }) {
  useHostedBar({ title: "News and Injuries" });
  const hasTeam = !!ctx.myFranchiseId;
  const [scope, setScope] = useState<"mine" | "league">("league");
  const [limit, setLimit] = useState(NEWS_STEP);
  const mine = hasTeam && scope === "mine";
  const { data, isLoading } = useQuery<any>({ queryKey: [`${L(ctx)}/fun/news?mine=${mine ? 1 : 0}`], staleTime: 5 * 60_000 });
  const items: any[] = data?.items ?? [];
  const shown = items.slice(0, limit);
  const days: { day: string; list: any[] }[] = [];
  for (const n of shown) { const last = days[days.length - 1]; if (last && last.day === n.date) last.list.push(n); else days.push({ day: n.date, list: [n] }); }
  return (
    <HostedRoot>
      <div className="body">
        {hasTeam && (
          <div className="pad" style={{ paddingTop: 12 }}>
            <Seg items={[{ id: "mine", label: "My Players" }, { id: "league", label: "Whole League" }]} active={scope} onChange={(id) => { setScope(id as "mine" | "league"); setLimit(NEWS_STEP); }} />
          </div>
        )}
        {isLoading && <div style={{ paddingTop: 10 }}><Quiet>Loading the news.</Quiet></div>}
        {!isLoading && items.length === 0 && <div style={{ paddingTop: 10 }}><Quiet>No news on {mine ? "your players" : "this league's players"} in the last seven days.</Quiet></div>}
        {days.map((g, gi) => (
          <div key={g.day}>
            <SectionHead title={newsDay(g.day)} level={3} />
            <HostedCard>
              {g.list.map((n) => {
                const h = newsHeadline(n);
                return (
                  <HostedPlayerRow key={n.id} name={n.playerName ?? "Player"} playerId={n.playerId} club={newsClub(n) ?? undefined} pos={newsPositions(n) ?? undefined}
                    meta={[ageText(n.age), n.franchise].filter(Boolean) as string[]}
                    detail={<span className={h.tone === "bad" ? "hmv-bad" : h.tone === "ok" ? "hmv-ok" : undefined}>{h.text}</span>} />
                );
              })}
              {gi === days.length - 1 && items.length > limit && <MoreRow onClick={() => setLimit(limit + NEWS_STEP)}>Load More</MoreRow>}
            </HostedCard>
          </div>
        ))}
        {data?.updatedAt && items.length > 0 && <div className="onl">From MLB's transactions feed and the live injured list. Refreshes every ten minutes.</div>}
      </div>
    </HostedRoot>
  );
}
