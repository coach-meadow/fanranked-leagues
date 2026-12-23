/**
 * Dynasty Front Office, Team View: one team in fine detail. The statement lays its roster out
 * season by season with the team's rank under each number; the dot strips place it among the league's teams; and the
 * what-if tries a trade with one partner, and cuts, on its roster and its rookie picks. Nothing is saved: every change
 * asks the server for both teams as they would stand (POST front-office/dynasty/what-if) and the statement, the dots
 * and the ledger redraw from the answer. The ledger is a second read beside the trade calculator, in Frank's dollars
 * by season; it gives no verdict. Any member may try it on any team.
 */
import { useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import { Panel, PanelFoot, Seg } from "@/components/leagues/look/kit";
import { ordinal, plural } from "@shared/hosted/ordinal";
import type { DfoLedgerRow, DfoPlayer, DfoRanks, DfoSeason, DfoTeam, DfoTradePick, DfoWhatIf } from "@shared/hosted/foDynastyTypes";
import { errMsg } from "../../Sheet";
import { Cell, GHead, GRow, GridButton, HC, Head, HeadNote, NAME_GREEN, PhoneHead, Scroll, Sub, SubHead, Tools, TryButton } from "../foParts";
import { GridTable, KPn, PhoneButtons, PhoneNote, Strip, TeamPicker, V, toneCls, yy, type Col } from "../kdParts";
import { RankBy } from "../RankBy";
import { useFoEndpoints } from "../foEndpoints";
import { RankTag, playerLine, playersByKey, rosterOf, signedPick, type DfoProps } from "./dfoParts";

// ── The what-if ──────────────────────────────────────────────────────────────

interface Moves { partner: string | null; send: string[]; cut: string[]; get: string[]; sendPicks: string[]; getPicks: string[] }
const noMoves = (partner: string | null): Moves => ({ partner, send: [], cut: [], get: [], sendPicks: [], getPicks: [] });
const moveCount = (m: Moves) => m.send.length + m.cut.length + m.get.length + m.sendPicks.length + m.getPicks.length;
const flip = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

interface Trade { moves: Moves; answer: DfoWhatIf | null; busy: boolean; apply: (next: Moves) => void }

/**
 * One team's what-if. The buttons follow `moves` at once; the statement follows the server's last answer, which stays up
 * while the next one loads. A refusal shows as a toast and the moves go back to the last set the server answered.
 */
function useTrade(leagueId: string, teamId: string, firstPartner: string | null): Trade {
  const { toast } = useToast();
  const ep = useFoEndpoints();
  const [moves, setMoves] = useState<Moves>(() => noMoves(firstPartner));
  const [answer, setAnswer] = useState<DfoWhatIf | null>(null);
  const [busy, setBusy] = useState(false);
  const turn = useRef(0);
  const answered = useRef<Moves>(moves);
  const apply = (next: Moves) => {
    const mine = ++turn.current;
    setMoves(next);
    if (moveCount(next) === 0) { answered.current = next; setAnswer(null); setBusy(false); return; }
    setBusy(true);
    ep.whatIf(leagueId, "dynasty", { team: teamId, scenario: next })
      .then((r) => r.json())
      .then((data: DfoWhatIf) => { if (turn.current !== mine) return; answered.current = next; setAnswer(data); setBusy(false); })
      .catch((e: unknown) => {
        if (turn.current !== mine) return;
        setMoves(answered.current);
        setBusy(false);
        toast({ title: "That what-if did not run", description: errMsg(e), variant: "destructive" });
      });
  };
  return { moves, answer, busy, apply };
}

// ── The statement ────────────────────────────────────────────────────────────

interface Line {
  key: keyof DfoRanks; label: string; phoneLabel?: string;
  fmt: (n: number) => string;
  /** The what-if's change as it prints. */
  delta: (d: number) => string;
  /** The word after the rank: "3rd most". */
  word: string;
  /** A rise in it is bad for the team (salaries, age), so it prints red. */
  lessIsGood?: boolean;
  row?: "tot" | "b";
  /** Green above zero, red below (a surplus). */
  signed?: boolean;
  phone?: boolean;
}

function statementLines(fo: DfoProps): Line[] {
  const { f, page } = fo;
  const { shape } = page;
  const dd = (d: number) => (Number.isInteger(d) ? f.signed0(d) : f.sur(d));
  const count = (d: number) => `${d > 0 ? "+" : ""}${d}`;
  const usd0 = (n: number) => f.usd0(n);
  return [
    ...(shape.values ? [
      { key: "value", label: "Frank $ on the Roster", fmt: usd0, delta: dd, word: "most", row: "tot", phone: true },
      { key: "hit", label: "Hitters", fmt: usd0, delta: dd, word: "most" },
      { key: "pit", label: "Pitchers", fmt: usd0, delta: dd, word: "most" },
      { key: "u25", label: "From Players 25 and Under", fmt: usd0, delta: dd, word: "most", phone: true },
      { key: "old", label: "From Players 30 and Over", fmt: usd0, delta: dd, word: "most", phone: true },
      { key: "n1", label: `Players Worth ${page.unit}1 or More`, fmt: String, delta: count, word: "most" },
      { key: "age", label: "Average Age, Weighted by Value", phoneLabel: "Average Age", fmt: (n: number) => n.toFixed(1), delta: (d: number) => `${d > 0 ? "+" : ""}${d.toFixed(1)}`, word: "youngest", lessIsGood: true, phone: true },
    ] as Line[] : []),
    ...(shape.cost === "salary" ? [
      { key: "salary", label: "Salaries if Every Player Stays", phoneLabel: "Salaries", fmt: (n: number) => f.usd(n), delta: dd, word: "highest", lessIsGood: true, phone: true },
      ...(shape.values ? [{ key: "net", label: "Frank $ Less Salary", phoneLabel: "Less Salary", fmt: (n: number) => f.signed0(n), delta: dd, word: "best", row: "b", signed: true }] : []),
      ...(shape.cap ? [{ key: "room", label: "Cap Room", fmt: (n: number) => f.usd(n), delta: dd, word: "most", row: "b", phone: true }] : []),
    ] as Line[] : []),
    ...(shape.picks ? [
      { key: "picks", label: "Rookie Picks Held", fmt: String, delta: count, word: "most", phone: true },
      { key: "pickValue", label: "Pick Value", fmt: (n: number) => f.pick(n), delta: signedPick, word: "most", row: "b", phone: true },
    ] as Line[] : []),
  ];
}

/** One statement cell: the figure, and under it the what-if's change or the team's rank. */
function StatementCell({ line, b, sep, phone }: { line: Line; b: DfoSeason; sep: boolean; phone?: boolean }) {
  const n = b[line.key] as number | null;
  if (n == null) return <Cell sep={sep} className={phone ? "px-[3px] text-[12px]" : undefined}>-</Cell>;
  const d = b.change?.[line.key];
  const rank = b.rank[line.key];
  const moved = d != null && d !== 0;
  const tone = line.signed ? toneCls(n) : line.key === "room" && b.over ? "text-destructive" : "";
  return (
    <Cell sep={sep} className={phone ? "px-[3px] text-[12px]" : undefined}>
      <span className={cn(line.row === "b" && "font-semibold", tone)}>{line.fmt(n)}</span>
      {moved ? <Sub tone={(d > 0) === !line.lessIsGood ? "up" : "down"}>{line.delta(d)}{phone ? "" : " what if"}</Sub> : !phone && rank != null ? <Sub>{ordinal(rank)} {line.word}</Sub> : null}
    </Cell>
  );
}

// ── The ledger ───────────────────────────────────────────────────────────────

function LedgerRows({ fo, trade, team, cols, n, phone }: { fo: DfoProps; trade: Trade; team: DfoTeam; cols: string; n: number; phone?: boolean }) {
  const { f } = fo;
  const blank = (label: string): DfoLedgerRow => ({ label, names: "Nothing yet", seasons: fo.page.seasons.map(() => null), total: null, pickValue: null });
  const led = trade.answer?.ledger ?? { sends: blank(`${team.abbr} Sends`), gets: blank(`${team.abbr} Gets`), net: { ...blank(`Net for ${team.abbr}`), names: "" }, cut: null };
  const tight = phone ? "px-[3px] text-[12px]" : undefined;
  const row = (r: DfoLedgerRow, net: boolean, sub: string | null) => (
    <GRow key={r.label} cols={cols} phone={phone} minH={phone ? 42 : undefined} tone={net ? "tot" : null} data-testid={`fo-ledger-${net ? "net" : r.label.endsWith("Sends") ? "sends" : "gets"}`}>
      <Cell l className={tight}><span className="font-semibold">{r.label}</span>{sub && <Sub wrap>{sub}</Sub>}</Cell>
      {r.seasons.slice(0, n).map((v, k) => <Cell key={fo.page.seasons[k]} sep={k === 0} className={tight}><span className={net ? toneCls(v) : undefined}>{v == null ? "-" : net ? f.sur(v) : f.fv(v)}</span></Cell>)}
      {!phone && fo.page.shape.values && <Cell sep><span className={cn("font-semibold", net && toneCls(r.total))}>{r.total == null ? "-" : net ? f.sur(r.total) : f.fv(r.total)}</span></Cell>}
      {!phone && fo.page.shape.picks && <Cell><span className={net ? toneCls(r.pickValue) : undefined}>{signedPick(r.pickValue)}</span></Cell>}
    </GRow>
  );
  return <>{row(led.sends, false, led.sends.names)}{row(led.gets, false, led.gets.names)}{row(led.net, true, led.cut)}</>;
}

// ── Both sides of the trade ──────────────────────────────────────────────────

const PLAYER_ROWS = 14, PLAYER_ROWS_PHONE = 5, PICK_ROWS_PHONE = 2;

function playerCols(fo: DfoProps, head: string, act: { label: string; w: string; cell: (p: DfoPlayer) => ReactNode }, gone: (p: DfoPlayer) => boolean, phone: boolean): Col<DfoPlayer>[] {
  const { page, f, rk } = fo;
  return [
    { k: "name", label: head, w: "minmax(0,1fr)", l: true, cell: (p) => <><KPn id={p.playerId} name={p.name} off={gone(p)} phone={phone} />{phone && <RankTag rk={rk} playerId={p.playerId} />}<Sub team={p.mlbTeam}>{playerLine(p, p.minors && "Minors")}</Sub></> },
    ...(!phone && page.shape.values ? [0, 1, 2].map((k): Col<DfoPlayer> => ({ k: `v${k}`, label: yy(page.seasons[k]), w: "50px", sep: k === 0, cell: (p) => f.fv(p.values[k]) })) : []),
    ...(page.shape.values ? [{ k: "tot", label: phone ? "7-Yr" : "Seven-Year", w: phone ? "54px" : "76px", cell: (p: DfoPlayer) => <b className="font-semibold">{f.fv(p.total)}</b> }] : []),
    ...(!phone && page.shape.cost === "salary" ? [{ k: "sal", label: `${yy(page.seasons[0])} Salary`, w: "70px", cell: (p: DfoPlayer) => (p.salary?.seasons[0] != null ? f.usd(p.salary.seasons[0]) : "-") }] : []),
    ...(!phone && rk.opt ? [{ k: "rankBy", label: rk.head, w: "78px", cell: (p: DfoPlayer) => rk.show(p.playerId) }] : []),
    { k: "act", label: act.label, w: act.w, cell: act.cell, cls: "flex flex-wrap items-center justify-end gap-[5px]" },
  ];
}

function pickCols(fo: DfoProps, head: string, act: { label: string; w: string; cell: (pk: DfoTradePick) => ReactNode }): Col<DfoTradePick>[] {
  return [
    { k: "name", label: head, w: "minmax(0,1fr)", l: true, cell: (pk) => <V b sub={pk.from}>{pk.label}</V> },
    { k: "value", label: "Pick Value", w: "76px", cell: (pk) => fo.f.pick(pk.value) },
    { k: "act", label: act.label, w: act.w, cell: act.cell },
  ];
}

interface Sides {
  mine: Col<DfoPlayer>[]; theirs: Col<DfoPlayer>[]; minePk: Col<DfoTradePick>[]; theirPk: Col<DfoTradePick>[];
  myRows: DfoPlayer[]; theirRows: DfoPlayer[]; myPicks: DfoTradePick[]; theirPicks: DfoTradePick[];
}

function sidesFor(fo: DfoProps, trade: Trade, team: DfoTeam, partner: DfoTeam | null, phone: boolean): Sides {
  const m = trade.moves;
  const by = playersByKey(fo.page);
  const set = (next: Partial<Moves>) => trade.apply({ ...m, ...next });
  const mine = playerCols(fo, `${team.abbr} Players`, {
    label: "Move Him", w: phone ? "118px" : "150px",
    cell: (p) => (<>
      <TryButton phone={phone} className={phone ? "w-auto flex-1 px-1" : undefined} state={m.send.includes(p.playerId) ? "sel" : null} disabled={!partner} onClick={() => set({ send: flip(m.send, p.playerId), cut: m.cut.filter((x) => x !== p.playerId) })} data-testid={`fo-trade-${p.playerId}`}>{m.send.includes(p.playerId) ? "Trading" : "Trade"}</TryButton>
      <TryButton phone={phone} className={phone ? "w-auto flex-1 px-1" : undefined} state={m.cut.includes(p.playerId) ? "cut" : null} onClick={() => set({ cut: flip(m.cut, p.playerId), send: m.send.filter((x) => x !== p.playerId) })} data-testid={`fo-cut-${p.playerId}`}>{m.cut.includes(p.playerId) ? (phone ? "Undo" : "Undo Cut") : "Cut"}</TryButton>
    </>),
  }, (p) => m.send.includes(p.playerId) || m.cut.includes(p.playerId), phone);
  const theirs = playerCols(fo, `${partner?.abbr ?? ""} Players`, {
    label: "Ask For", w: phone ? "84px" : "96px",
    cell: (p) => <TryButton phone={phone} state={m.get.includes(p.playerId) ? "go" : null} onClick={() => set({ get: flip(m.get, p.playerId) })} data-testid={`fo-get-${p.playerId}`}>{m.get.includes(p.playerId) ? "Acquiring" : "Acquire"}</TryButton>,
  }, (p) => m.get.includes(p.playerId), phone);
  const minePk = pickCols(fo, `${team.abbr} Rookie Picks`, { label: "Move It", w: phone ? "84px" : "96px", cell: (pk) => <TryButton phone={phone} state={m.sendPicks.includes(pk.key) ? "sel" : null} disabled={!partner} onClick={() => set({ sendPicks: flip(m.sendPicks, pk.key) })}>{m.sendPicks.includes(pk.key) ? "Trading" : "Trade"}</TryButton> });
  const theirPk = pickCols(fo, `${partner?.abbr ?? ""} Rookie Picks`, { label: "Ask For", w: phone ? "84px" : "96px", cell: (pk) => <TryButton phone={phone} state={m.getPicks.includes(pk.key) ? "go" : null} onClick={() => set({ getPicks: flip(m.getPicks, pk.key) })}>{m.getPicks.includes(pk.key) ? "Acquiring" : "Acquire"}</TryButton> });
  const listed = (fid: string | undefined) => fo.page.tradePicks.filter((pk) => pk.listed && pk.ownerId === fid);
  return {
    mine, theirs, minePk, theirPk, myRows: rosterOf(by, team), theirRows: partner ? rosterOf(by, partner).slice(0, phone ? PLAYER_ROWS_PHONE : PLAYER_ROWS) : [],
    myPicks: phone ? listed(team.franchiseId).slice(0, PICK_ROWS_PHONE) : listed(team.franchiseId), theirPicks: phone ? listed(partner?.franchiseId).slice(0, PICK_ROWS_PHONE) : listed(partner?.franchiseId),
  };
}

const changeLine = (n: number) => (n === 0 ? "Today's roster" : plural(n, "what-if move"));
const pickerSub = (fo: DfoProps, t: DfoTeam) => (fo.page.shape.values ? `${fo.f.usd0(t.total.value)} over seven` : plural(t.roster.length, "player"));

// ── The page ─────────────────────────────────────────────────────────────────

export function DfoTeamView({ fo }: { fo: DfoProps }) {
  const base = fo.page.teams.find((t) => t.franchiseId === fo.teamId) ?? fo.page.teams[0];
  if (!base) return null;
  return (
    <div data-testid="fo-team">
      <TeamPicker teams={fo.page.teams.map((t) => ({ franchiseId: t.franchiseId, abbr: t.abbr, name: t.name, sub: pickerSub(fo, t) }))} active={base.franchiseId} onPick={(id) => fo.setPlace({ team: id })} />
      <TeamBooks key={base.franchiseId} fo={fo} base={base} />
    </div>
  );
}

/** One team's statement, dot strips and what-if. Keyed by team, so a new team starts from today's roster. */
function TeamBooks({ fo, base }: { fo: DfoProps; base: DfoTeam }) {
  const { page, si } = fo;
  const others = page.teams.filter((t) => t.franchiseId !== base.franchiseId);
  const trade = useTrade(fo.leagueId, base.franchiseId, others[0]?.franchiseId ?? null);
  const [all, setAll] = useState(false);
  const team = trade.answer?.team ?? base;
  const partner = others.find((t) => t.franchiseId === trade.moves.partner) ?? null;
  const n = page.seasons.length;
  const lines = statementLines(fo);
  const colsStatement = `minmax(220px,1.6fr) repeat(${n},minmax(84px,1fr))`;
  const colsLedger = `minmax(220px,1.6fr) repeat(${n},minmax(64px,.8fr))${page.shape.values ? " minmax(90px,1fr)" : ""}${page.shape.picks ? " minmax(80px,.9fr)" : ""}`;
  const s = sidesFor(fo, trade, base, partner, false);
  const moves = moveCount(trade.moves);
  const myRows = all ? s.myRows : s.myRows.slice(0, PLAYER_ROWS);
  return (
    <>
      <div className="mt-3.5 flex flex-wrap items-start gap-3.5">
        <Panel className="flex-[999_1_700px]" data-testid="fo-statement" aria-busy={trade.busy || undefined}>
          <Head title={<>{base.name}: Seven-Season Statement</>}>
            <div className="flex items-center gap-2.5">
              <span className={cn("text-[12px]", moves ? cn("font-semibold", NAME_GREEN) : "text-muted-foreground")} aria-live="polite">{changeLine(moves)}</span>
              <TryButton onClick={() => trade.apply(noMoves(trade.moves.partner))}>Reset</TryButton>
            </div>
          </Head>
          <Scroll minWidth={820}>
            <GHead cols={colsStatement}><HC l>Seven Seasons</HC>{page.seasons.map((y, i) => <HC key={y} sep={i === 0}>{y}</HC>)}</GHead>
            {lines.map((line) => (
              <GRow key={line.key} cols={colsStatement} tone={line.row === "tot" ? "tot" : null} data-testid={`fo-line-${line.key}`}>
                <Cell l className={line.row === "tot" ? "font-semibold" : undefined}>{line.label}</Cell>
                {team.seasons.map((b, i) => <StatementCell key={b.season} line={line} b={b} sep={i === 0} />)}
              </GRow>
            ))}
          </Scroll>
          {!fo.bare && <PanelFoot>{page.copy.statementFoot}</PanelFoot>}
        </Panel>

        <Panel className="flex-[1_1_360px]" data-testid="fo-stands">
          <Head title={<>Where {base.abbr} Stands</>}>
            <Seg items={page.seasons.map((y) => ({ key: String(y), label: yy(y) }))} active={String(page.seasons[si])} onChange={(k) => fo.setPlace({ season: Number(k) })} itemClassName="min-h-[28px]" label="Season" />
          </Head>
          {(team.strips[si] ?? []).map((x) => <Strip key={x.key} s={x} />)}
          {!fo.bare && <PanelFoot>Each dot is a team, placed at its real total. The green dot is {base.abbr}; a dashed ring marks where it stood before the what-if; the navy dot is the trade partner once a trade is in.</PanelFoot>}
        </Panel>
      </div>

      <Panel className="mt-3.5" data-testid="fo-what-if">
        <Head title="Trade and What If">{!fo.bare && <HeadNote>Nothing is saved. The statement and the dots above move with every change, for both teams.</HeadNote>}</Head>
        <Tools>
          <span className="text-[12px] text-muted-foreground">Trade with</span>
          <Seg items={others.map((t) => ({ key: t.franchiseId, label: t.abbr, testId: `fo-partner-${t.franchiseId}` }))} active={partner?.franchiseId ?? ""} onChange={(k) => trade.apply(noMoves(k))} itemClassName="min-h-[28px]" label="Trade partner" />
          <RankBy metrics={page.metrics} rk={fo.rk} />
        </Tools>
        <Scroll minWidth={900}>
          <GHead cols={colsLedger}>
            <HC l>{partner ? `Trade With ${partner.name}` : "Trade"}</HC>
            {page.seasons.map((y, i) => <HC key={y} sep={i === 0}>{y}</HC>)}
            {page.shape.values && <HC sep>Seven-Year</HC>}
            {page.shape.picks && <HC>Pick Value</HC>}
          </GHead>
          <LedgerRows fo={fo} trade={trade} team={base} cols={colsLedger} n={n} />
        </Scroll>
        {trade.answer?.capNotes.map((note) => <p key={note} className="m-0 border-t border-border/70 px-5 py-2 text-[12px] text-muted-foreground" data-testid="fo-cap-note">{note}</p>)}

        <div className="flex flex-wrap border-t border-border">
          <div className="min-w-0 flex-[1_1_560px] border-r border-border">
            <SubHead>{base.name}: Trade Away or Cut</SubHead>
            <GridTable cols={s.mine} rows={myRows} rowKey={(p) => p.key} tone={(p, i) => (trade.moves.send.includes(p.playerId) || trade.moves.cut.includes(p.playerId) ? "in" : i % 2 === 1 ? "alt" : null)} />
            {s.myRows.length > PLAYER_ROWS && <Tools><TryButton onClick={() => setAll(!all)} data-testid="fo-roster-all">{all ? `Show the top ${PLAYER_ROWS}` : `Show all ${s.myRows.length}`}</TryButton></Tools>}
            {page.shape.picks && s.myPicks.length > 0 && <GridTable cols={s.minePk} rows={s.myPicks} rowKey={(pk) => pk.key} tone={(pk, i) => (trade.moves.sendPicks.includes(pk.key) ? "in" : i % 2 === 1 ? "alt" : null)} />}
          </div>
          <div className="min-w-0 flex-[1_1_520px]">
            <SubHead>{partner ? `${partner.name}: Ask For` : "Ask For"}</SubHead>
            <GridTable cols={s.theirs} rows={s.theirRows} rowKey={(p) => p.key} tone={(p, i) => (trade.moves.get.includes(p.playerId) ? "mine" : i % 2 === 1 ? "alt" : null)} />
            {!fo.bare && <Tools><span className="text-[12px] text-muted-foreground">The partner's {PLAYER_ROWS} most valuable players.{page.copy.partnerPicks ? ` ${page.copy.partnerPicks}` : ""}</span></Tools>}
            {page.shape.picks && s.theirPicks.length > 0 && <GridTable cols={s.theirPk} rows={s.theirPicks} rowKey={(pk) => pk.key} tone={(pk, i) => (trade.moves.getPicks.includes(pk.key) ? "mine" : i % 2 === 1 ? "alt" : null)} />}
          </div>
        </div>
        {!fo.bare && <PanelFoot className="border-t border-border/70">{page.copy.whatIfFoot}</PanelFoot>}
      </Panel>
    </>
  );
}

// ── Phone ────────────────────────────────────────────────────────────────────

export function DfoTeamViewPhone({ fo }: { fo: DfoProps }) {
  const base = fo.page.teams.find((t) => t.franchiseId === fo.teamId) ?? fo.page.teams[0];
  if (!base) return null;
  return (
    <div data-testid="fo-team">
      <div className="grid grid-cols-5 gap-1 border-b border-border bg-background px-3 py-2.5" data-testid="fo-team-picker">
        {fo.page.teams.map((t) => (
          <GridButton key={t.franchiseId} on={t.franchiseId === base.franchiseId} title={t.name} onClick={() => fo.setPlace({ team: t.franchiseId })} className={t.franchiseId === base.franchiseId ? undefined : "text-foreground"} data-testid={`fo-pick-${t.franchiseId}`}>
            <span className="block font-display text-[15px] font-normal leading-none">{t.abbr}</span>
          </GridButton>
        ))}
      </div>
      <TeamBooksPhone key={base.franchiseId} fo={fo} base={base} />
    </div>
  );
}

const PHONE_SEASONS = 4;

function TeamBooksPhone({ fo, base }: { fo: DfoProps; base: DfoTeam }) {
  const { page, si } = fo;
  const others = page.teams.filter((t) => t.franchiseId !== base.franchiseId);
  const trade = useTrade(fo.leagueId, base.franchiseId, others[0]?.franchiseId ?? null);
  const [all, setAll] = useState(false);
  const team = trade.answer?.team ?? base;
  const partner = others.find((t) => t.franchiseId === trade.moves.partner) ?? null;
  const n = Math.min(PHONE_SEASONS, page.seasons.length);
  const cols = `minmax(0,1.5fr) repeat(${n},minmax(0,1fr))`;
  const lines = statementLines(fo).filter((line) => line.phone);
  const s = sidesFor(fo, trade, base, partner, true);
  const moves = moveCount(trade.moves);
  const myRows = all ? s.myRows : s.myRows.slice(0, PLAYER_ROWS_PHONE);
  const tight = "px-[3px] text-[12px]";
  return (
    <>
      <div className="flex items-center justify-between gap-2 pr-3">
        <PhoneHead>{base.name}</PhoneHead>
        <span className="flex items-center gap-2 pt-2">
          <span className={cn("text-[11.5px]", moves ? cn("font-semibold", NAME_GREEN) : "text-muted-foreground")} aria-live="polite">{changeLine(moves)}</span>
          <TryButton phone className="w-auto px-3" onClick={() => trade.apply(noMoves(trade.moves.partner))}>Reset</TryButton>
        </span>
      </div>
      <div data-testid="fo-statement" aria-busy={trade.busy || undefined}>
        <GHead phone cols={cols}><HC l className={tight}>Seasons</HC>{page.seasons.slice(0, n).map((y, i) => <HC key={y} sep={i === 0} className={tight}>{yy(y)}</HC>)}</GHead>
        {lines.map((line) => (
          <GRow key={line.key} phone cols={cols} minH={42} tone={line.row === "tot" ? "tot" : null} data-testid={`fo-line-${line.key}`}>
            <Cell l className={tight}>{line.phoneLabel ?? line.label}</Cell>
            {team.seasons.slice(0, n).map((b, i) => <StatementCell key={b.season} line={line} b={b} sep={i === 0} phone />)}
          </GRow>
        ))}
      </div>

      <PhoneHead>Where {base.abbr} Stands</PhoneHead>
      <div className="grid gap-1 px-3 pb-2.5 pt-1" style={{ gridTemplateColumns: `repeat(${page.seasons.length},minmax(0,1fr))` }}>
        {page.seasons.map((y, i) => <GridButton key={y} on={i === si} onClick={() => fo.setPlace({ season: y })}>{yy(y)}</GridButton>)}
      </div>
      {(team.strips[si] ?? []).slice(0, 2).map((x) => <Strip key={x.key} s={x} phone />)}

      <div data-testid="fo-what-if">
        <PhoneHead>Trade and What If</PhoneHead>
        <div className="px-3.5 text-[11.5px] text-muted-foreground">Trade with</div>
        <div className="grid gap-[3px] px-3 pb-2.5 pt-1.5" style={{ gridTemplateColumns: `repeat(${Math.min(9, Math.max(1, others.length))},minmax(0,1fr))` }}>
          {others.map((t) => <GridButton key={t.franchiseId} on={t.franchiseId === partner?.franchiseId} onClick={() => trade.apply(noMoves(t.franchiseId))} className="text-[11px]" data-testid={`fo-partner-${t.franchiseId}`}>{t.abbr}</GridButton>)}
        </div>
        {fo.rk.opt && <div className="px-3 pb-2"><RankBy metrics={page.metrics} rk={fo.rk} phone /></div>}
        {page.shape.values && (<>
          <GHead phone cols={cols}><HC l className={cn(tight, "whitespace-normal")}>{partner ? `Trade With ${partner.name}` : "Trade"}</HC>{page.seasons.slice(0, n).map((y, i) => <HC key={y} sep={i === 0} className={tight}>{yy(y)}</HC>)}</GHead>
          <LedgerRows fo={fo} trade={trade} team={base} cols={cols} n={n} phone />
        </>)}
        {trade.answer?.capNotes.map((note) => <PhoneNote key={note}>{note}</PhoneNote>)}

        <PhoneHead>{base.name}: Trade Away or Cut</PhoneHead>
        <GridTable phone minH={54} cols={s.mine} rows={myRows} rowKey={(p) => p.key} tone={(p, i) => (trade.moves.send.includes(p.playerId) || trade.moves.cut.includes(p.playerId) ? "in" : i % 2 === 1 ? "alt" : null)} />
        {s.myRows.length > PLAYER_ROWS_PHONE && <PhoneButtons><TryButton phone onClick={() => setAll(!all)} data-testid="fo-roster-all">{all ? `Show the top ${PLAYER_ROWS_PHONE}` : `Show all ${s.myRows.length}`}</TryButton></PhoneButtons>}
        {page.shape.picks && s.myPicks.length > 0 && <GridTable phone minH={50} cols={s.minePk} rows={s.myPicks} rowKey={(pk) => pk.key} tone={(pk, i) => (trade.moves.sendPicks.includes(pk.key) ? "in" : i % 2 === 1 ? "alt" : null)} />}

        <PhoneHead>{partner ? `${partner.name}: Ask For` : "Ask For"}</PhoneHead>
        <GridTable phone minH={54} cols={s.theirs} rows={s.theirRows} rowKey={(p) => p.key} tone={(p, i) => (trade.moves.get.includes(p.playerId) ? "mine" : i % 2 === 1 ? "alt" : null)} />
        {page.shape.picks && s.theirPicks.length > 0 && <GridTable phone minH={50} cols={s.theirPk} rows={s.theirPicks} rowKey={(pk) => pk.key} tone={(pk, i) => (trade.moves.getPicks.includes(pk.key) ? "mine" : i % 2 === 1 ? "alt" : null)} />}
        {!fo.bare && <PhoneNote>Trade sends a player{page.shape.picks ? " or pick" : ""} to the partner; Cut drops him. Nothing is saved, and the trade calculator's verdict stays on the dynasty trade values.</PhoneNote>}
      </div>
    </>
  );
}
