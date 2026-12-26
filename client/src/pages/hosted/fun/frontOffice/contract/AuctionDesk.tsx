/**
 * The blind daily Free-Agent Auction on the desktop: today's
 * nomination as tiles of the best free agents with the bid under them, the players up for bid, every team's room to bid,
 * and the results by day, by team and by price. The read, the three writes and every rule are ../BlindAuction's hook and
 * the server's; the page carries no other team's bid.
 */
import { Fragment, useState, type ReactNode } from "react";
import { TeamBadge } from "@/components/ui/team-badge";
import { Empty } from "@/components/leagues/look/kit";
import { cn } from "@/lib/utils";
import { BASEBALL_POSITION_CODES } from "@shared/constants/sports";
import { posList } from "@shared/hosted/playerPositions";
import { blindBidValue, blindLotsByDay, blindLotsByTeam, blindLotsTotal, blindStartingBid, type BlindAuctionPage, type BlindClosedLot, type BlindLotGroup, type BlindMe, type BlindOpenLot } from "@shared/hosted/blindAuction";
import { bidStep } from "@shared/hosted/dynastyLedger";
import { FOCUS } from "../../AppShell";
import { Card, CardHead } from "../../DesktopShell";
import { FrameBand, KeyMark, LeagueFrameProvider, Segmented } from "../../leagueFrame";
import { useBlindAuction, useFreeAgentSearch, type Draft } from "../BlindAuction";
import { NAME_GREEN, NAVY, Pn, foFmt, nextSort, pct, playerSub, sortRows, type FoFmt, type FoProps, type SortState } from "../foParts";
import { axisStep } from "./plot";
import { BIG, DETAIL, DeskWaiting, Fig, GO_BTN, MoreRow, NAVY_FILL, PLAIN_BTN, PlayerOne, PlayerTwo, SQUARE, SortBtn, TRACK, TeamTag, ToolRow, ariaSort, figureWidth, listRow, useTdClass, useThClass } from "./parts";

interface Ctx { page: BlindAuctionPage; me: BlindMe | null; f: FoFmt; busy: boolean }

const plural = (n: number, one: string) => (n === 1 ? `1 ${one}` : `${n} ${one}s`);
const signedLine = (g: Pick<BlindLotGroup, "signed" | "spent">, f: FoFmt) => `${g.signed} signed, ${f.usd(g.spent)}`;

/** The Free-Agent Auction view. */
export function AuctionDesk({ fo }: { fo: FoProps }) {
  const a = useBlindAuction(fo.leagueId);
  const { page, busy } = a;
  const { isLoading, error, refetch } = a.query;
  if (isLoading || error || !page) return <DeskWaiting loading={isLoading} title="Free-Agent Auction" what="The Free-Agent Auction" onRetry={() => { void refetch(); }} />;
  const s: Ctx = { page, me: page.me, f: foFmt(page.unit), busy };
  const line = (text: string) => <p className="m-0 px-5 py-3 text-[13px]">{text}</p>;
  // A league whose auction is live, or whose auction tables are not in place yet: the server's one sentence.
  if (!page.on || !page.ready) return <div data-testid="blind-auction"><Card><CardHead title={page.title} />{line(page.line)}</Card></div>;
  return (
    <div data-testid="blind-auction">
      {page.state === "open"
        ? <Nominate s={s} fo={fo} onNominate={a.onNominate} />
        : <Card><CardHead title={page.title} info={<AuctionRules page={page} />} />{line(page.line)}</Card>}
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
        <UpForBid s={s} a={a} />
        <LeagueFrameProvider value="open"><Room s={s} /></LeagueFrameProvider>
      </div>
      <Results s={s} />
    </div>
  );
}

/** How It Works: the dates, what a nomination is, and the league's own rule sentences. */
export function AuctionRules({ page, nominate }: { page: BlindAuctionPage; nominate?: boolean }) {
  return <>{nominate && <><span>{page.help.nominate}</span><span>{page.line}</span></>}<span>{page.help.blind}</span><b className="font-semibold">How It Works</b>{page.rules.map((r) => <span key={r}>{r}</span>)}</>;
}

const LABEL = "mb-1 block text-[11.5px] text-muted-foreground";

/** The bid itself: a starting salary, a number of years this team has a slot for, and what the two are worth. */
function BidFields({ s, draft, onChange, id, children }: { s: Ctx; draft: Draft; onChange: (d: Draft) => void; id: string; children: ReactNode }) {
  const { page, me, f } = s;
  if (!me) return null;
  const step = bidStep(Number(draft.salary) || page.minBid, page.minBid, me.topBid);
  const go = (n: number) => onChange({ ...draft, salary: String(n) });
  return (
    <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
      <div>
        <label htmlFor={`${id}-salary`} className={LABEL}>Starting Salary</label>
        <span className="inline-flex items-center gap-2">
          <button type="button" data-no-touch-target aria-label="One dollar less" disabled={!step.less} onClick={() => go(step.down)} className={PLAIN_BTN}>-</button>
          <span className="inline-flex items-center text-[15px] font-bold">{page.unit}<input id={`${id}-salary`} data-testid={`${id}-salary`} type="number" inputMode="numeric" min={page.minBid} max={me.topBid} step={1} value={draft.salary} onChange={(e) => onChange({ ...draft, salary: e.target.value })}
            className={cn("ml-1 h-7 w-10 rounded-[5px] border border-border bg-background px-1.5 text-left text-[15px] font-bold tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none", FOCUS)} /></span>
          <button type="button" data-no-touch-target aria-label="One dollar more" disabled={!step.more} onClick={() => go(step.up)} className={PLAIN_BTN}>+</button>
        </span>
      </div>
      <div><span className={LABEL}>Years</span><Segmented items={me.yearChoices.map((y) => ({ key: String(y), label: plural(y, "Year") }))} active={String(draft.years)} onChange={(k) => onChange({ ...draft, years: Number(k) })} label="Years" /></div>
      <div><span className={LABEL}>Bid Value</span><b className={cn("block pb-px text-[28px] font-normal", BIG)} data-testid={`${id}-value`}>{f.usd(blindBidValue({ salary: Number(draft.salary) || 0, years: draft.years }))}</b></div>
      <span className="inline-flex gap-2">{children}</span>
    </div>
  );
}

const MyLimits = ({ s }: { s: Ctx }) => (s.me ? <p className="m-0 mt-2.5 text-[12px] text-muted-foreground">Top Bid <b className="font-semibold text-foreground">{s.f.usd(s.me.topBid)}</b> · Open Roster Spots <b className="font-semibold text-foreground">{s.me.openSpots}</b> · {s.me.slotsLine}</p> : null);

// ── Today's nomination ───────────────────────────────────────────────────────

interface Nominee { id: string; name: string; team: string | null; positions: string[]; age: number | null; value: number | null; price: number | null }
const TILES = 8;

function Nominate({ s, fo, onNominate }: { s: Ctx; fo: FoProps; onNominate: (playerId: string, draft: Draft) => Promise<boolean> }) {
  const { page, me, f, busy } = s;
  const [q, setQ] = useState("");
  const [pick, setPick] = useState<Nominee | null>(null);
  const [typed, setTyped] = useState<{ id: string; draft: Draft } | null>(null);
  const term = q.trim(), can = !!me?.canNominate;
  const fas = useFreeAgentSearch(fo.leagueId, term, can);
  const up = new Set(page.open.map((l) => l.playerId));
  const market = fo.page.market.freeAgents;
  // The market's best free agents who are not up for bid already, in Frank's order (the server's).
  const best: Nominee[] = market.filter((p) => !up.has(p.playerId)).slice(0, TILES).map((p) => ({ id: p.playerId, name: p.name, team: p.mlbTeam, positions: p.positions, age: p.age, value: fo.values ? p.values[0] ?? null : null, price: fo.values ? p.price : null }));
  const found: Nominee[] = (fas.data?.players ?? []).slice(0, TILES).map((p) => {
    const m = market.find((x) => x.playerId === p.id);
    return { id: p.id, name: p.name, team: p.team, positions: p.positions ?? [], age: m?.age ?? null, value: fo.values ? m?.values[0] ?? null : null, price: fo.values ? m?.price ?? null : null };
  });
  const searching = term.length >= 2;
  const shown = searching ? found : best;
  const at = pick ?? shown.find((p) => !up.has(p.id)) ?? null;
  const draft = at && typed?.id === at.id ? typed.draft : { salary: String(blindStartingBid(at?.price, page.minBid, me?.topBid ?? page.minBid)), years: me?.yearChoices[0] ?? 1 };
  const search = can && (
    <label className="inline-flex items-center gap-2 text-[12px]" htmlFor="blind-search">Free Agent
      <input id="blind-search" data-testid="blind-search" type="search" value={q} onChange={(e) => { setQ(e.target.value); setPick(null); }} placeholder="Player name" autoComplete="off" className={cn("h-8 w-[190px] rounded-[7px] border border-border bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground", FOCUS)} />
    </label>
  );
  const note = (text: ReactNode) => <p className="m-0 px-5 py-3 text-[13px] text-muted-foreground">{text}</p>;
  return (
    <Card>
      <CardHead title="Today's Nomination" info={<AuctionRules page={page} nominate />} right={search} />
      {!me ? note(page.help.noTeam) : !can ? (
        <div data-testid="blind-nominate-closed">
          {me.nominatedToday.map((n) => <p key={n.lotId} className="m-0 px-5 pt-3 text-[13px]">Nominated Today: <Pn id={n.playerId} name={n.name} /></p>)}
          {note(me.nominateWhy)}
        </div>
      ) : (
        <div data-testid="blind-nominate">
          {searching && fas.isLoading ? note("Searching") : shown.length === 0 ? note(searching ? page.help.noMatch : page.help.search) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(136px,1fr))] gap-2.5 px-5 py-3.5">
              {shown.map((p) => {
                const on = p.id === at?.id, taken = up.has(p.id);
                return (
                  <button key={p.id} type="button" data-no-touch-target aria-pressed={on} disabled={taken} data-testid={`blind-pick-${p.id}`} onClick={() => setPick(p)}
                    className={cn("flex flex-col rounded-lg border px-2.5 py-[9px] text-left text-[13px] disabled:opacity-60", FOCUS, on ? "border-primary shadow-[inset_0_0_0_1px_hsl(var(--primary))]" : "border-border")}>
                    <span className={cn("block min-h-[32px] font-semibold leading-[1.2]", NAME_GREEN)}>{p.name}</span>
                    <span className="my-1 block text-[12px] text-muted-foreground">{p.team && <TeamBadge team={p.team} className="mr-1.5" />}{posList(p.positions).join(", ")}</span>
                    <span className="mt-auto flex justify-between tabular-nums">{taken ? <span className="text-muted-foreground">Up for Bid</span> : <><b className="font-semibold">{p.price != null ? f.usd(p.price) : ""}</b><span className="text-muted-foreground">{p.value != null ? f.fv(p.value) : ""}</span></>}</span>
                  </button>
                );
              })}
            </div>
          )}
          {at && (
            <div className="border-t border-border px-5 py-3">
              <div className="flex flex-wrap items-center gap-x-7 gap-y-2.5 text-[13px]">
                <span><Pn id={at.id} name={at.name} /><span className="block text-[11.5px] text-muted-foreground">{at.team && <TeamBadge team={at.team} className="mr-1.5" />}{playerSub({ positions: at.positions, age: at.age })}</span></span>
                {at.value != null && <Fig label={`${fo.page.valuesHead} ${fo.page.season}`}>{f.fv(at.value)}</Fig>}
                {at.price != null && <Fig label="Projected Price">{f.usd(at.price)}</Fig>}
                <BidFields s={s} draft={draft} onChange={(d) => setTyped({ id: at.id, draft: d })} id="blind-nominate">
                  <button type="button" data-no-touch-target disabled={busy} data-testid="blind-nominate-go" onClick={async () => { if (await onNominate(at.id, draft)) { setPick(null); setTyped(null); setQ(""); } }} className={GO_BTN}>{busy ? "Saving" : "Nominate"}</button>
                  {pick && <button type="button" data-no-touch-target disabled={busy} onClick={() => { setPick(null); setQ(""); document.getElementById("blind-search")?.focus(); }} className={PLAIN_BTN}>Pick Another Player</button>}
                </BidFields>
              </div>
              <MyLimits s={s} />
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

// ── Up for bid ───────────────────────────────────────────────────────────────

type UpSort = "name" | "by" | "time" | "bid";
type Auction = ReturnType<typeof useBlindAuction>;

function UpForBid({ s, a }: { s: Ctx; a: Auction }) {
  const { page, me, f, busy } = s;
  // Soonest to close first (the sort's first click is the biggest, so time runs the other way).
  const [sort, setSort] = useState<SortState<UpSort>>({ key: "time", dir: 1 });
  const th = useThClass(), td = useTdClass();
  const by: Record<UpSort, (l: BlindOpenLot) => string | number | null> = { name: (l) => l.name, by: (l) => l.nominatedBy.name, time: (l) => Date.parse(l.closesAt), bid: (l) => l.myBid?.value ?? null };
  const head = (k: UpSort, label: string, first?: boolean) => <th scope="col" aria-sort={ariaSort(sort, k)} className={th({ first })}><SortBtn k={k} label={label} sort={sort} onSort={(x) => setSort(nextSort(sort, x))} /></th>;
  const act = (lot: BlindOpenLot) => {
    if (a.editing === lot.lotId) return null;
    if (!lot.biddable) return <span className="block max-w-[170px] whitespace-normal text-[12px] text-muted-foreground">{page.help.closing}</span>;
    if (!me) return null;
    if (!lot.myBid) return <button type="button" data-no-touch-target disabled={busy || !!me.bidWhy} title={me.bidWhy ?? undefined} data-testid={`blind-bid-${lot.lotId}`} onClick={() => a.onEdit(lot)} className={GO_BTN}>Bid</button>;
    return (
      <span className="inline-flex gap-1.5">
        <button type="button" data-no-touch-target disabled={busy} data-testid={`blind-change-${lot.lotId}`} onClick={() => a.onEdit(lot)} className={PLAIN_BTN}>Change</button>
        {lot.myBid.canWithdraw && <button type="button" data-no-touch-target disabled={busy} data-testid={`blind-withdraw-${lot.lotId}`} onClick={() => { void a.onWithdraw(lot); }} className={PLAIN_BTN}>Withdraw</button>}
      </span>
    );
  };
  return (
    <Card className="!mb-6">
      <CardHead title="Up for Bid" info={<span>{page.help.bid}</span>} right={page.open.length > 0 && <span className="text-[12px] text-muted-foreground">{plural(page.open.length, "player")}</span>} />
      <div data-testid="blind-open">
        {page.open.length === 0 ? <Empty className="py-4 md:px-5">{page.help.openEmpty}</Empty> : <>
          {me?.bidWhy && <p className="m-0 border-b border-border px-5 py-2.5 text-[12.5px] text-muted-foreground">{me.bidWhy}</p>}
          <div className="relative overflow-x-auto">
            <table className="w-full border-separate border-spacing-0 text-[13px]">
              <thead><tr>{head("name", "Player", true)}{head("by", "Nominated By")}{head("time", "Time Left")}{head("bid", "My Bid")}<th scope="col" className={th({ last: true })}><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {sortRows(page.open, by[sort.key], sort.dir).map((lot, i) => (
                  <Fragment key={lot.lotId}>
                    <tr className={cn(listRow(i, lot.nominatedBy.mine), "font-normal")}>
                      <td className={cn(td({ first: true }), "py-2")}><PlayerTwo p={{ ...lot }} /></td>
                      <td className={td()}><TeamTag id={lot.nominatedBy.franchiseId} name={lot.nominatedBy.name} /></td>
                      <td className={cn(td(), "whitespace-nowrap tabular-nums")}><b className="font-semibold">{lot.timeLeft.replace(/ left$/, "")}</b><span className="block text-[11.5px] text-muted-foreground">{lot.closesText}</span></td>
                      <td className={cn(td(), "tabular-nums")}>{lot.myBid ? <><b className="font-semibold">{lot.myBid.line}</b><span className="block text-[11.5px] text-muted-foreground">Bid Value {f.usd(lot.myBid.value)}</span></> : <span className="text-muted-foreground">No Bid</span>}</td>
                      <td className={td({ right: true, last: true })}>{act(lot)}</td>
                    </tr>
                    {a.editing === lot.lotId && (
                      <tr><td colSpan={5} className="border-b border-border bg-[#F3F6FA] px-5 py-3 dark:bg-muted/40" data-testid={`blind-form-${lot.lotId}`}>
                        <BidFields s={s} draft={a.draft} onChange={a.setDraft} id={`blind-lot-${lot.lotId}`}>
                          <button type="button" data-no-touch-target disabled={busy} data-testid={`blind-save-${lot.lotId}`} onClick={() => { void a.onSave(lot); }} className={GO_BTN}>{busy ? "Saving" : lot.myBid ? "Save My Bid" : "Place My Bid"}</button>
                          <button type="button" data-no-touch-target disabled={busy} onClick={() => a.onEdit(null)} className={PLAIN_BTN}>Cancel</button>
                        </BidFields>
                        <MyLimits s={s} />
                        {lot.myBid?.keepWhy && <p className="m-0 mt-1.5 text-[12px] text-muted-foreground">{lot.myBid.keepWhy}</p>}
                      </td></tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </>}
      </div>
    </Card>
  );
}

// ── Who can bid ──────────────────────────────────────────────────────────────

function Room({ s }: { s: Ctx }) {
  const { page, f } = s;
  type K = "name" | "room" | "spots" | "top";
  const [sort, setSort] = useState<SortState<K>>({ key: "room", dir: -1 });
  const th = useThClass(), td = useTdClass();
  const by: Record<K, (t: BlindAuctionPage["teams"][number]) => string | number> = { name: (t) => t.name, room: (t) => t.room, spots: (t) => t.openSpots, top: (t) => t.topBid };
  const figs = [["room", "Room"], ["spots", "Spots"], ["top", "Top Bid"]] as const;
  const width = figureWidth(figs.map((x) => x[1]), page.teams.map((t) => [f.usd(t.room), String(t.openSpots), f.usd(t.topBid)])) - 8;
  const btn = (k: K, label: string) => <SortBtn k={k} label={label} sort={sort} onSort={(x) => setSort(nextSort(sort, x))} />;
  return (
    <Card>
      <CardHead title="Who Can Bid" info={<span>{page.help.teams}</span>} />
      <table className="w-full border-separate border-spacing-0 text-[13px]" data-testid="blind-teams">
        <thead><tr><th scope="col" aria-sort={ariaSort(sort, "name")} className={th({ first: true })}>{btn("name", "Team")}</th>{figs.map(([k, label], i) => <th key={k} scope="col" aria-sort={ariaSort(sort, k)} style={{ width }} className={th({ right: true, last: i === 2 })}>{btn(k, label)}</th>)}</tr></thead>
        <tbody>{sortRows(page.teams, by[sort.key], sort.dir).map((t, i) => (
          <tr key={t.franchiseId} className={listRow(i, t.mine)}>
            <td className={td({ first: true })}><TeamTag id={t.franchiseId} name={t.name} /></td>
            <td className={cn(td({ right: true }), "font-semibold tabular-nums")}>{f.usd(t.room)}</td><td className={cn(td({ right: true }), "tabular-nums")}>{t.openSpots}</td><td className={cn(td({ right: true, last: true }), "tabular-nums")}>{f.usd(t.topBid)}</td>
          </tr>
        ))}</tbody>
      </table>
    </Card>
  );
}

// ── Results ──────────────────────────────────────────────────────────────────

type ResultView = "day" | "team" | "price";
type ResultFilter = "all" | "bids" | "won";
const RESULT_VIEWS: { key: ResultView; label: string }[] = [{ key: "day", label: "By Day" }, { key: "team", label: "By Team" }, { key: "price", label: "By Price" }];
const MONTHS: Record<string, string> = { Jan: "January", Feb: "February", Mar: "March", Apr: "April", Jun: "June", Jul: "July", Aug: "August", Sep: "September", Oct: "October", Nov: "November", Dec: "December" };
/** "Dec 6" as a day's heading says it: "December 6". */
const longDay = (t: string) => t.replace(/^[A-Z][a-z]{2}\b/, (m) => MONTHS[m] ?? m);
const lotTerms = (lot: BlindClosedLot) => (lot.price == null ? lot.bidsText : `${lot.years != null ? `for ${lot.years} ${lot.years === 1 ? "yr" : "yrs"}, ` : ""}${lot.bidsText}`);

function Results({ s }: { s: Ctx }) {
  const { page, f, me } = s;
  const [view, setView] = useState<ResultView>("day");
  const [filter, setFilter] = useState<ResultFilter>("all");
  const lots = page.closed.filter((l) => (filter === "bids" ? !!l.myLine : filter === "won" ? !!l.winner?.mine : true));
  const none = <Empty className="py-4 md:px-5">{page.closed.length === 0 ? page.help.closedEmpty : filter === "won" ? "You have not won a player yet." : "You have not bid on a player who was awarded."}</Empty>;
  return (
    <Card>
      <CardHead title="Results" info={<><span>{signedLine(blindLotsTotal(page.closed), f)} in first-year salary.</span>{view === "price" && <span>One dot a signing, stacked where prices match. Click a dot for the winner, the years, the bids and your own bid.</span>}</>} right={page.closed.length > 0 && <Segmented items={RESULT_VIEWS} active={view} onChange={setView} label="Layout" />} />
      <div data-testid="blind-closed">
        {page.closed.length > 0 && me && <ToolRow><Segmented items={[{ key: "all", label: "All Results" }, { key: "bids", label: "My Bids" }, { key: "won", label: "I Won" }]} active={filter} onChange={setFilter} label="Which results" /></ToolRow>}
        {lots.length === 0 ? none : view === "team" ? <ByTeam lots={lots} f={f} /> : view === "price" ? <ByPrice lots={lots} f={f} /> : <ByDay lots={lots} f={f} />}
      </div>
    </Card>
  );
}

const Winner = ({ lot, size = 22 }: { lot: BlindClosedLot; size?: number }) => (lot.winner ? <TeamTag id={lot.winner.franchiseId} name={lot.winner.name} size={size} /> : <span className="text-muted-foreground">No Valid Bid</span>);

function ByDay({ lots, f }: { lots: BlindClosedLot[]; f: FoFmt }) {
  const [all, setAll] = useState(false);
  const days = blindLotsByDay(lots);
  // The last two days, unless the whole list is short.
  const cut = lots.length >= 20 && days.length > 2;
  return (
    <>
      {(cut && !all ? days.slice(0, 2) : days).map((d) => (
        <div key={d.key}>
          <FrameBand className="justify-between"><span>{longDay(d.key)}</span><span className="font-normal text-muted-foreground">{signedLine(d, f)}</span></FrameBand>
          {d.lots.map((lot) => (
            <div key={lot.lotId} className={cn("flex items-center gap-3 border-b border-border/70 px-5 py-1.5 text-[13px]", lot.winner?.mine && "bg-primary/10")}>
              <span className="w-[270px] shrink-0"><PlayerOne p={{ ...lot, age: null }} /></span>
              <span className="min-w-0 flex-1"><Winner lot={lot} /></span>
              {lot.myLine && <span className="w-[270px] shrink-0 text-right text-[12px] leading-snug text-muted-foreground">{lot.myLine}</span>}
              <span className="w-[160px] shrink-0 text-right tabular-nums">{lot.price != null && <b className="font-semibold">{f.usd(lot.price)} </b>}<span className="text-muted-foreground">{lotTerms(lot)}</span></span>
            </div>
          ))}
        </div>
      ))}
      {cut && <MoreRow all={all} onAll={setAll} count={lots.length} top={2} less="Show the Last 2 Days" />}
    </>
  );
}

export function ByTeam({ lots, f }: { lots: BlindClosedLot[]; f: FoFmt }) {
  const teams = blindLotsByTeam(lots);
  const most = Math.max(1, ...teams.map((t) => t.spent));
  if (teams.length === 0) return <Empty className="py-4 md:px-5">No player in this list was signed.</Empty>;
  return (
    <div data-testid="blind-by-team">
      {teams.map((t) => (
        <div key={t.key} className={cn("grid grid-cols-[190px_64px_minmax(0,1fr)] items-center gap-3.5 border-b border-border/70 px-5 py-2.5 text-[13px]", t.team?.mine && "bg-primary/10")}>
          <TeamTag id={t.key} name={t.team!.name} size={28} sub={`${t.signed} signed`} />
          <b className={cn("text-[26px] font-normal", BIG)}>{f.usd(t.spent)}</b>
          <span className="min-w-0">
            <span className={cn("flex h-[34px] overflow-hidden rounded", TRACK)}>{t.lots.map((l, i) => { const w = pct(l.price, most); return <span key={l.lotId} title={`${l.name}, ${f.usd(l.price)}, ${lotTerms(l)}`} style={{ width: `${w}%` }} className={cn("grid h-full shrink-0 place-items-center overflow-hidden border-r border-background text-[11.5px] font-semibold tabular-nums text-white", i % 2 ? "bg-[#3D5580] dark:bg-[#5B7090]" : NAVY_FILL)}>{w >= 3 ? f.usd(l.price) : ""}</span>; })}</span>
            <span className="mt-1 block text-[12px] text-muted-foreground">{t.lots.map((l, i) => <Fragment key={l.lotId}>{i > 0 && " · "}<span className="whitespace-nowrap"><Pn id={l.playerId} name={l.name} /> {f.usd(l.price)}, {lotTerms(l).replace(/^for /, "")}, {l.closedText}</span></Fragment>)}</span>
          </span>
        </div>
      ))}
    </div>
  );
}

const SPOTS = BASEBALL_POSITION_CODES.filter((p) => p !== "DH" && p !== "UTIL");
const spotOf = (l: BlindClosedLot) => SPOTS.find((p) => posList(l.positions).includes(p)) ?? "DH";
const DOT = 17;

export function ByPrice({ lots, f }: { lots: BlindClosedLot[]; f: FoFmt }) {
  const [picked, setPicked] = useState<string | null>(null);
  const priced = lots.filter((l) => l.price != null);
  if (priced.length === 0) return <Empty className="py-4 md:px-5">No player in this list was signed.</Empty>;
  const top = Math.max(...priced.map((l) => l.price!)), step = axisStep(top, 6), end = top * 1.06;
  const pick = priced.find((l) => l.lotId === picked) ?? sortRows(priced, (l) => l.price, -1)[0];
  const rows = [...SPOTS, "DH"].map((spot) => {
    const at = new Map<number, BlindClosedLot[]>();
    for (const l of priced) if (spotOf(l) === spot) at.set(l.price!, [...(at.get(l.price!) ?? []), l]);
    return { spot, at: Array.from(at), deep: Math.max(0, ...Array.from(at.values(), (x) => x.length)) };
  }).filter((r) => r.deep > 0);
  const ticks = Array.from({ length: Math.floor(end / step) + 1 }, (_, i) => i * step);
  return (
    <div data-testid="blind-by-price">
      <div className={cn(DETAIL, "border-t-0 text-[13px]")} aria-live="polite">
        <PlayerTwo p={pick} /><Winner lot={pick} size={24} />
        <Fig label="Salary">{f.usd(pick.price)}</Fig><Fig label="Years">{pick.years ?? "-"}</Fig><Fig label="Bids">{pick.bids}</Fig><Fig label="Closed">{pick.closedText}</Fig>
        {pick.myLine && <span className="max-w-[330px] text-[12px] text-muted-foreground">{pick.myLine}</span>}
      </div>
      <div className="flex justify-end gap-4 px-5 pt-3 text-[12px] text-muted-foreground"><KeyMark className={`${SQUARE} bg-primary`}>My Signings</KeyMark><KeyMark className={`${SQUARE} ${NAVY_FILL}`}>Other Teams</KeyMark></div>
      <div className="px-5 pb-3 pt-1">
        <div className="relative ml-11 mr-4 h-5">{ticks.map((v) => <span key={v} style={{ left: `${pct(v, end)}%` }} className="absolute -translate-x-1/2 text-[12px] tabular-nums text-muted-foreground">{f.usd(v)}</span>)}</div>
        {rows.map((r) => (
          <div key={r.spot} className="flex items-center border-t border-border/70">
            <b className={cn("w-11 shrink-0 text-[13px]", NAVY)}>{r.spot}</b>
            <div className="relative mr-4 flex-1" style={{ height: r.deep * DOT + 10 }}>
              {ticks.map((v) => <i key={v} aria-hidden style={{ left: `${pct(v, end)}%` }} className="absolute inset-y-0 w-px bg-border/70" />)}
              {r.at.flatMap(([price, list]) => list.map((l, i) => {
                const on = l.lotId === pick.lotId;
                return <button key={l.lotId} type="button" data-no-touch-target aria-pressed={on} aria-label={`${l.name}, ${f.usd(price)}`} title={`${l.name}, ${f.usd(price)}`} onClick={() => setPicked(l.lotId)} style={{ left: `calc(${pct(price, end)}% - 7px)`, bottom: 5 + i * DOT }} className={cn("absolute h-[15px] w-[15px] rounded-full border-2", FOCUS, l.winner?.mine ? "bg-primary" : NAVY_FILL, on ? "border-foreground" : "border-background")} />;
              }))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
