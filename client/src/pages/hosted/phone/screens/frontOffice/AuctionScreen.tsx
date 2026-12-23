/**
 * Free-Agent Auction, blind daily (spec block `auction`, tools/s5.mjs): the contract Front Office's tabs with the
 * auction lit; three tiles (the day and when it opened, the last nomination day, the lots up for bid); today's
 * nomination from a search field that opens the free-agent sheet; each lot one standard player row (the nominating team
 * under the name, your bid and the time left in amber on the detail line, one 76 by 40 Bid or Change button), four then
 * All N; the results as player rows (salary in Bebas, years under it, the winner and the bid count on the detail line).
 * Withdraw moves into the bid sheet. Who Can Bid and How It Works fold under the results.
 *
 * Data and writes: today's BlindAuction hook (useBlindAuction: GET L/contracts/blind-auction, POST nominate and bid) and
 * free-agent search (GET L/free-agents?auction=blind&q=), unchanged. The day tiles read the Free-Agent Auction phase of
 * GET L/contracts/offseason (the calendar the Team tab's offseason card reads, the same query key).
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BLIND_LOT_HOURS, type BlindAuctionPage, type BlindOpenLot } from "@shared/hosted/blindAuction";
import { bidStep } from "@shared/hosted/dynastyLedger";
import { etToday } from "@shared/hosted/etTime";
import { posList } from "@shared/hosted/playerPositions";
import { sampleToday } from "@/lib/sampleMode";
import { useBlindAuction, useFreeAgentSearch, type Draft, type FreeAgent } from "../../../fun/frontOffice/BlindAuction";
import { ageText } from "../player/cardModel";
import { HostedPlayerRow, HostedRoot, Kpis, PlayerList, QuietLine, SectionHead, Seg, usd } from "../../primitives/HostedKit";
import { HostedIcon } from "../../icons";
import { HostedSheet } from "../../shell/HostedSheet";
import { useHostedBar } from "../../shell/barContext";
import type { HostedScreenProps } from "../../types";
import { ContractTabs } from "./ContractFoScreen";
import { Stepper } from "./FoParts";
import { auctionTiles, closesWords, lotBidLine } from "./foWords";
import "./fo.css";
import { plural } from "@shared/hosted/ordinal";

const LOTS_SHOWN = 4;
const RESULTS_SHOWN = 3;

export function AuctionScreen({ ctx }: HostedScreenProps) {
  const settings = ctx.d?.ctx?.settings ?? ctx.league?.settings;
  useHostedBar({ title: "Free-Agent Auction" });
  const a = useBlindAuction(ctx.leagueId);
  const off = useQuery<any>({ queryKey: [`/api/hosted/leagues/${ctx.leagueId}/contracts/offseason`] });
  const { page } = a;
  const tabs = <ContractTabs settings={settings} active="auction" />;
  if (a.query.isLoading) return <HostedRoot>{tabs}<QuietLine>Loading the Free-Agent Auction.</QuietLine></HostedRoot>;
  if (a.query.error || !page) return <HostedRoot>{tabs}<QuietLine>The Free-Agent Auction did not load. <button type="button" className="td link" onClick={() => { void a.query.refetch(); }}>Try Again</button></QuietLine></HostedRoot>;
  // A league whose auction is live, or whose auction tables are not in place yet: the server's one sentence.
  if (!page.on || !page.ready) return <HostedRoot>{tabs}<QuietLine>{page.line}</QuietLine></HostedRoot>;
  const phase = (off.data?.calendar?.phases ?? []).find((p: any) => p.key === "faAuction") ?? null;
  return (
    <HostedRoot>
      {tabs}
      <Kpis items={auctionTiles(phase, sampleToday() ?? etToday(), page.open.length)} n={3} />
      <Nominate a={{ ...a, page }} leagueId={ctx.leagueId} />
      <Lots a={{ ...a, page }} />
      <Results page={page} />
      <Folds page={page} />
      <div style={{ height: 10 }} />
    </HostedRoot>
  );
}

type Auction = ReturnType<typeof useBlindAuction> & { page: BlindAuctionPage };

/** The salary stepper, the years, the team's top bid and its deal slots: a bid's fields in the sheet. */
function BidFields({ page, draft, onChange }: { page: BlindAuctionPage; draft: Draft; onChange: (d: Draft) => void }) {
  const me = page.me;
  if (!me) return null;
  const salary = Number(draft.salary) || page.minBid;
  const step = bidStep(salary, page.minBid, me.topBid);
  return (
    <div className="hp5-bid">
      <div className="xs hp5-lab">Starting Salary</div>
      <Stepper label={usd(salary, page.unit)} onPrev={() => onChange({ ...draft, salary: String(step.down) })} onNext={() => onChange({ ...draft, salary: String(step.up) })} prevLabel="Lower the salary" nextLabel="Raise the salary" />
      {me.yearChoices.length > 0 && (<>
        <div className="xs hp5-lab">Years</div>
        <div className="pad"><Seg items={me.yearChoices.map((y) => ({ id: String(y), label: plural(y, "Year") }))} active={String(draft.years)} onChange={(id) => onChange({ ...draft, years: Number(id) })} /></div>
      </>)}
      <div className="onl">Top Bid <b>{usd(me.topBid, page.unit)}</b> · Open Roster Spots <b>{me.openSpots}</b><br />{me.slotsLine}</div>
    </div>
  );
}

// ── Today's nomination ───────────────────────────────────────────────────────

function Nominate({ a, leagueId }: { a: Auction; leagueId: string }) {
  const { page } = a;
  const me = page.me;
  const [open, setOpen] = useState(false);
  if (!me) return <><SectionHead title="Today's Nomination" level={3} /><div className="onl">{page.help.noTeam}</div></>;
  return (
    <>
      <SectionHead title="Today's Nomination" meta={me.canNominate ? "Yours Is Open" : undefined} level={3} />
      {me.canNominate ? (<>
        <div className="pad">
          <button type="button" className="sel" style={{ minHeight: 44 }} onClick={() => setOpen(true)} data-testid="blind-search-open">
            <HostedIcon name="search" size="s" /><span style={{ fontWeight: 400, color: "var(--tx3)" }}>Find a free agent to nominate</span>
          </button>
        </div>
        <div className="onl">{page.help.nominate}</div>
      </>) : (<>
        {me.nominatedToday.map((n) => <div key={n.lotId} className="onl">Nominated Today: <b>{n.name}</b></div>)}
        <div className="onl">{me.nominateWhy}</div>
      </>)}
      {open && <NominateSheet a={a} leagueId={leagueId} onClose={() => setOpen(false)} />}
    </>
  );
}

/** The free-agent sheet: search by name, pick one, then the bid; Nominate is today's write. */
function NominateSheet({ a, leagueId, onClose }: { a: Auction; leagueId: string; onClose: () => void }) {
  const { page, busy } = a;
  const [q, setQ] = useState("");
  const [pick, setPick] = useState<FreeAgent | null>(null);
  const [draft, setDraft] = useState<Draft>({ salary: String(page.minBid), years: 1 });
  const term = q.trim();
  const fas = useFreeAgentSearch(leagueId, term, !pick && !!page.me?.canNominate);
  const up = new Set(page.open.map((l) => l.playerId));
  const found = fas.data?.players ?? [];
  return (
    <HostedRoot className="hp-layer">
      <HostedSheet title="Nominate" onClose={onClose}>
        {!pick ? (<>
          <div className="pad" style={{ paddingTop: 4 }}>
            <label className="sel hp5-search" style={{ minHeight: 44 }}>
              <HostedIcon name="search" size="s" />
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Player name" autoComplete="off" aria-label="Free agent" data-testid="blind-search" />
            </label>
          </div>
          {term.length < 2 ? <div className="onl">{page.help.search}</div>
            : fas.isLoading ? <div className="onl">Searching.</div>
            : found.length === 0 ? <div className="onl">{page.help.noMatch}</div>
            : <div style={{ marginTop: 8 }}>{found.slice(0, 8).map((p) => (
              <HostedPlayerRow key={p.id} name={p.name} playerId={p.id} club={p.team} pos={posList(p.positions ?? []).join(", ")}
                meta={[up.has(p.id) ? "Up for Bid" : null]}
                act={up.has(p.id) ? undefined : { label: "Pick", kind: "out", onClick: () => setPick(p), ariaLabel: `Pick ${p.name}` }} />
            ))}</div>}
        </>) : (<>
          <HostedPlayerRow name={pick.name} playerId={pick.id} club={pick.team} pos={posList(pick.positions ?? []).join(", ")} />
          <BidFields page={page} draft={draft} onChange={setDraft} />
          <div className="pad hp5-two">
            <button type="button" className="btn" disabled={busy} data-testid="blind-nominate-go" onClick={async () => { if (await a.onNominate(pick.id, draft)) onClose(); }}>{busy ? "Saving" : "Nominate"}</button>
            <button type="button" className="btn out" disabled={busy} onClick={() => setPick(null)}>Pick Another</button>
          </div>
          <div className="onl" style={{ paddingBottom: 12 }}>{page.help.nominate}</div>
        </>)}
      </HostedSheet>
    </HostedRoot>
  );
}

// ── Up for bid ───────────────────────────────────────────────────────────────

function Lots({ a }: { a: Auction }) {
  const { page, busy } = a;
  const me = page.me;
  const [all, setAll] = useState(false);
  const editing = page.open.find((l) => l.lotId === a.editing) ?? null;
  const row = (lot: BlindOpenLot) => {
    const by = lot.nominatedBy.mine ? "You" : lot.nominatedBy.name;
    const left = closesWords(lot.timeLeft);
    const detail = !lot.biddable ? page.help.closing : (<>
      {lot.myBid ? <>Your Bid: <b style={{ color: "var(--tx)" }}>{lotBidLine(lot.myBid, page.unit)}</b></> : "No Bid Yet"}
      {left && <> · <span className="hp5-warn">{left}</span></>}
    </>);
    const act = !lot.biddable || !me ? undefined
      : lot.myBid ? { label: "Change", kind: "out" as const, disabled: busy, onClick: () => a.onEdit(lot), ariaLabel: `Change your bid on ${lot.name}` }
      : { label: "Bid", kind: "primary" as const, disabled: busy || !!me.bidWhy, onClick: () => a.onEdit(lot), ariaLabel: me.bidWhy ?? `Bid on ${lot.name}` };
    return <HostedPlayerRow key={lot.lotId} name={lot.name} playerId={lot.playerId} club={lot.mlbTeam} pos={posList(lot.positions).join(", ")} meta={[ageText(lot.age), `By ${by}`]} detail={detail} act={act} />;
  };
  return (
    <>
      <SectionHead title="Up for Bid" meta={`Blind · ${BLIND_LOT_HOURS} Hours Each`} level={3} />
      {page.open.length === 0 ? <QuietLine>{page.help.openEmpty}</QuietLine> : (
        <PlayerList more={page.open.length > LOTS_SHOWN ? (all ? "Show Fewer" : `All ${page.open.length} Up for Bid`) : undefined} onMore={() => setAll(!all)}>
          {(all ? page.open : page.open.slice(0, LOTS_SHOWN)).map(row)}
        </PlayerList>
      )}
      {me?.bidWhy && <div className="onl">{me.bidWhy}</div>}
      {editing && <BidSheet a={a} lot={editing} />}
    </>
  );
}

/** A lot's bid: salary and years, Save, and Withdraw (moved here from the row) where the bid can be withdrawn. */
function BidSheet({ a, lot }: { a: Auction; lot: BlindOpenLot }) {
  const { page, busy } = a;
  return (
    <HostedRoot className="hp-layer">
      <HostedSheet title={lot.myBid ? "Change Your Bid" : "Your Bid"} onClose={() => a.onEdit(null)}>
        <HostedPlayerRow name={lot.name} playerId={lot.playerId} club={lot.mlbTeam} pos={posList(lot.positions).join(", ")} meta={[ageText(lot.age), `By ${lot.nominatedBy.mine ? "You" : lot.nominatedBy.name}`]} detail={closesWords(lot.timeLeft)} />
        <BidFields page={page} draft={a.draft} onChange={a.setDraft} />
        <div className={lot.myBid?.canWithdraw ? "pad hp5-two" : "pad"}>
          <button type="button" className="btn full" disabled={busy} data-testid={`blind-save-${lot.lotId}`} onClick={() => a.onSave(lot)}>{busy ? "Saving" : lot.myBid ? "Save My Bid" : "Place My Bid"}</button>
          {lot.myBid?.canWithdraw && <button type="button" className="btn out full" disabled={busy} data-testid={`blind-withdraw-${lot.lotId}`} onClick={async () => { if (await a.onWithdraw(lot)) a.onEdit(null); }}>Withdraw</button>}
        </div>
        <div className="onl" style={{ paddingBottom: 12 }}>{page.help.bid}{lot.myBid?.keepWhy ? ` ${lot.myBid.keepWhy}` : ""}</div>
      </HostedSheet>
    </HostedRoot>
  );
}

// ── Results ──────────────────────────────────────────────────────────────────

function Results({ page }: { page: BlindAuctionPage }) {
  const [all, setAll] = useState(false);
  return (
    <>
      <SectionHead title="Results" meta="Salary" level={3} />
      {page.closed.length === 0 ? <QuietLine>{page.help.closedEmpty}</QuietLine> : (
        <PlayerList more={page.closed.length > RESULTS_SHOWN ? (all ? "Show Fewer" : `All ${page.closed.length} Results`) : undefined} onMore={() => setAll(!all)}>
          {(all ? page.closed : page.closed.slice(0, RESULTS_SHOWN)).map((l) => (
            <HostedPlayerRow key={l.lotId} name={l.name} playerId={l.playerId} club={l.mlbTeam} pos={posList(l.positions).join(", ")} me={!!l.winner?.mine}
              meta={[ageText(l.age)]} right={l.price != null ? usd(l.price, page.unit) : undefined} rightSub={l.years != null ? plural(l.years, "Year") : undefined}
              detail={l.winner ? `Won by ${l.winner.mine ? "You" : l.winner.name} · ${plural(l.bids, "Bid")}` : l.line} />
          ))}
        </PlayerList>
      )}
    </>
  );
}

/** Who Can Bid (every team's room, the most first) and How It Works (the rules), folded under the results. */
function Folds({ page }: { page: BlindAuctionPage }) {
  const [open, setOpen] = useState<"teams" | "rules" | null>(null);
  const fold = (key: "teams" | "rules", title: string, sub: string) => (
    <button type="button" className="lrow nodot" aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}>
      <span>{title}<span className="d">{sub}</span></span>
      <span className="chv"><HostedIcon name="chev" size="s" /></span>
    </button>
  );
  return (
    <div style={{ marginTop: 10 }}>
      {page.teams.length > 0 && fold("teams", "Who Can Bid", "Open spots and the top bid for each team")}
      {open === "teams" && (<>
        {page.teams.map((t) => (
          <div key={t.franchiseId} className={`trow${t.mine ? " me" : ""}`} style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>
            <span className="tn"><b>{t.name}</b><span>{plural(t.openSpots, "Open Spot")} · Room {usd(t.room, page.unit)}</span></span>
            <span className="tbig">{usd(t.topBid, page.unit)}</span>
          </div>
        ))}
        <div className="onl" style={{ paddingBottom: 8 }}>{page.help.teams}</div>
      </>)}
      {page.rules.length > 0 && fold("rules", "How It Works", page.help.blind)}
      {open === "rules" && <div className="onl hp5-rules">{page.rules.map((r, i) => <p key={i}>{r}</p>)}</div>}
    </div>
  );
}
