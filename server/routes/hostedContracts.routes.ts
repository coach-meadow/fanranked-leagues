/**
 * Salaries and contracts: the Cap Sheet, contract years, the offseason windows, arbitration, restricted free agency,
 * the books, the Front Office and the blind daily Free-Agent Auction.
 */
import { Router } from "express";
import { resolveContracts } from "@shared/hosted/keeperSalaryCap";
import { settingsViewerOf } from "../hosted/leagueApi";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { viewerTeamIds, type Membership } from "../hosted/membership";
import { DraftEngineError } from "../hosted/core/errors";
import { setSalary, setContractTerms } from "../hosted/contracts";
import { setYearsRead, setContractYears, keptRosterRead } from "../hosted/contractMode";
import { offseasonRead, decideContract, lockContract } from "../hosted/contractOffseason";
import { arbitrationRead, setArbitration } from "../hosted/arbitration";
import { rfaRead, answerRfa } from "../hosted/contractRfa";
import { capSheetPage, capBooksPage, capWhatIfPage } from "../hosted/capSheetPage";
import { contractCard } from "../hosted/contractCard";
import { frontOfficePage, frontOfficeWhatIf } from "../hosted/frontOffice";
import { keeperFrontOfficePage, keeperFrontOfficeWhatIf } from "../hosted/foKeeper";
import { dynastyFrontOfficePage, dynastyFrontOfficeWhatIf } from "../hosted/foDynasty";
import { blindAuctionRead, nominateBlind, placeBlindBid, withdrawBlindBid } from "../hosted/blindAuction";
import { cutPenaltiesFor } from "../hosted/dropRules";
import { playerRowsFor } from "../hosted/transactions";
import { leagueAction } from "./hostedRequest";

const router = Router();

// One salary per rostered player for the season against the team cap; the contract tools are gone.
router.get("/api/hosted/leagues/:id/cap-sheet", isAuthenticated, leagueAction("member", async (m, req) => {
  const season = Number(req.query.season) || m.league.seasonYear;
  // The page's read (hosted/capSheetPage.ts, shared with the app): seats masked as Hide Rosters Until the Deadline asks.
  const { ids, ...out } = await capSheetPage(db as any, m.league, season, settingsViewerOf(m));
  // With each player's age, for the hosted phone's player rows (an added field).
  return { ...out, capUnit: "$", playersById: await playerRowsFor(db as any, ids, { age: true }) };
}));

/** Generate Salaries: preview (apply false) or write a salary for every rostered player from Player Values or a rank curve. */
router.post("/api/hosted/leagues/:id/contracts/generate", isAuthenticated, leagueAction("commissioner", async (m, req) => {
  const { salaryGeneration } = await import("../hosted/salaryGen");
  return salaryGeneration(db as any, m.league.id, req.body?.options ?? {}, req.body?.apply === true, req.user.id);
}));

/** Salary Converter: raise or cut salaries by dollars or a percent. `apply` needs the token its preview returned. */
router.post("/api/hosted/leagues/:id/contracts/convert", isAuthenticated, leagueAction("commissioner", async (m, req) => {
  const { salaryConversion } = await import("../hosted/salaryGen");
  return salaryConversion(db as any, m.league.id, req.body?.options ?? {}, req.body?.apply === true, req.user.id, req.body?.token ? String(req.body.token) : null);
}));

// ── Contract mode: Set Contract Years and the commissioner's contract edit ──────────────────────────────

/** The team a contract read or write is for: the caller's acting team, or for the commissioner any team named. */
function contractTeam(m: Membership, asked: unknown): string {
  const fid = m.isCommissioner && typeof asked === "string" && asked ? asked : m.mine?.id;
  if (!fid || !m.franchises.some((f) => f.id === fid)) throw new DraftEngineError("bad_franchise", "you have no team in this league");
  return fid;
}

/** Set Contract Years: a team's deals still waiting for their years, and its contract slots (?team= for the commissioner). */
router.get("/api/hosted/leagues/:id/contracts/years", isAuthenticated, leagueAction("member", (m, req) =>
  setYearsRead(db as any, m.league, m.isCommissioner && typeof req.query.team === "string" ? String(req.query.team) : m.mine?.id ?? null),
));
/**
 * Pick a deal's years { playerId, years, kind?, team? } before the league's deadline after the auction, from the team's
 * slots left. `kind` is Floating or Static under Team's Choice; left out, the league's default.
 */
router.post("/api/hosted/leagues/:id/contracts/years", isAuthenticated, leagueAction("member", (m, req) => {
  const fid = contractTeam(m, req.body?.team);
  return setContractYears(db as any, m.league, fid, String(req.body?.playerId ?? ""), Number(req.body?.years), req.user.id, undefined, { byCommissioner: m.mine?.id !== fid, kind: typeof req.body?.kind === "string" ? req.body.kind : null });
}));
/** A team's contracts in a kept-model league: each player's deal, salaries and cut cost. */
router.get("/api/hosted/leagues/:id/contracts/roster", isAuthenticated, leagueAction("member", (m, req) => {
  const team = typeof req.query.team === "string" && m.franchises.some((f: any) => f.id === req.query.team) ? String(req.query.team) : m.mine?.id ?? null;
  return keptRosterRead(db as any, m.league, team);
}));
// ── Contract mode, the offseason: the calendar, the Decision Window, Tag and Let Go ─────

/** The contract offseason: its phases, the Decision Window, a team's held deals priced, who still owes (?team= for the commissioner). */
router.get("/api/hosted/leagues/:id/contracts/offseason", isAuthenticated, leagueAction("member", (m, req) =>
  offseasonRead(db as any, m.league, m.isCommissioner && typeof req.query.team === "string" ? String(req.query.team) : m.mine?.id ?? null, { commissioner: m.isCommissioner, worth: true }),
));
/** A decision on a held deal { playerId, action: tag | let_go | resign (kept model, with years), years?, team? } in the Decision Window (the commissioner any time it is held). */
router.post("/api/hosted/leagues/:id/contracts/decision", isAuthenticated, leagueAction("member", (m, req) => {
  const fid = contractTeam(m, req.body?.team);
  const years = req.body?.years == null || req.body?.years === "" ? null : Number(req.body.years);
  return decideContract(db as any, m.league, fid, String(req.body?.playerId ?? ""), { action: req.body?.action, years }, req.user.id, undefined, { byCommissioner: m.isCommissioner && m.mine?.id !== fid });
}));
/** The every-player-kept model: lock a floating player into a contract { playerId, years, team? } in the offseason window (the commissioner any time). */
router.post("/api/hosted/leagues/:id/contracts/lock", isAuthenticated, leagueAction("member", (m, req) => {
  const fid = contractTeam(m, req.body?.team);
  return lockContract(db as any, m.league, fid, String(req.body?.playerId ?? ""), Number(req.body?.years), req.user.id, undefined, { byCommissioner: m.isCommissioner && m.mine?.id !== fid });
}));
// ── Contract mode, step 2b: arbitration and restricted free agency (each off unless the league turns it on) ──

/** Arbitration: the window, the team's budget, the players it can raise (?team= for the commissioner). */
router.get("/api/hosted/leagues/:id/contracts/arbitration", isAuthenticated, leagueAction("member", (m, req) =>
  arbitrationRead(db as any, m.league, m.isCommissioner && typeof req.query.team === "string" ? String(req.query.team) : m.mine?.id ?? null, { commissioner: m.isCommissioner, holdsTeam: viewerTeamIds(m).size > 0 }),
));
/** Put a team's arbitration dollars on a player { playerId, amount, team? } (or, in commissioner mode, the commissioner's raise). */
router.post("/api/hosted/leagues/:id/contracts/arbitration", isAuthenticated, leagueAction("member", (m, req) => {
  const commish = resolveContracts(m.league.settings).arbitration.mode === "commissioner";
  const fid = commish ? null : contractTeam(m, req.body?.team);
  return setArbitration(db as any, m.league, fid, String(req.body?.playerId ?? ""), Number(req.body?.amount), req.user.id, undefined, { byCommissioner: m.isCommissioner && (commish || m.mine?.id !== fid) });
}));
/** Restricted free agency: the team's tenders and the league's (?team= for the commissioner). */
router.get("/api/hosted/leagues/:id/contracts/rfa", isAuthenticated, leagueAction("member", (m, req) =>
  rfaRead(db as any, m.league, m.isCommissioner && typeof req.query.team === "string" ? String(req.query.team) : m.mine?.id ?? null, { commissioner: m.isCommissioner }),
));
/** Answer an offer for a tendered player { playerId, action: match | take_pick, team? } within 24 hours. */
router.post("/api/hosted/leagues/:id/contracts/rfa", isAuthenticated, leagueAction("member", (m, req) => {
  const fid = contractTeam(m, req.body?.team);
  return answerRfa(db as any, m.league, fid, String(req.body?.playerId ?? ""), req.body?.action, req.user.id, undefined, { byCommissioner: m.isCommissioner && m.mine?.id !== fid });
}));
/** The commissioner changes any contract { salary?, years?, startSeason?, contractType?, reason?, team? } (contract leagues). */
router.put("/api/hosted/leagues/:id/contracts/:playerId/terms", isAuthenticated, leagueAction("commissioner", (m, req) => {
  const b = req.body ?? {};
  const num = (v: unknown) => (v == null || v === "" ? undefined : Number(v));
  return setContractTerms(db as any, m.league.id, String(req.params.playerId), { salary: num(b.salary), years: num(b.years), startSeason: num(b.startSeason), contractType: b.contractType ?? undefined }, req.user.id, { reason: typeof b.reason === "string" ? b.reason : null, franchiseId: typeof b.team === "string" ? b.team : null });
}));

// ── Contract mode, the books: five seasons, the what-if, the cut penalty and the contract card ──────────

/** The Cap Sheet's Five Seasons view in a contract league: every team's books and the league's totals (409 no_contracts otherwise). */
router.get("/api/hosted/leagues/:id/cap-books", isAuthenticated, leagueAction("member", (m) => capBooksPage(db as any, m.league)));
/** What-if { scenario: { cuts?, signings?, trade? }, team? } on the caller's team (any team for the commissioner). Writes nothing. */
router.post("/api/hosted/leagues/:id/cap-books/what-if", isAuthenticated, leagueAction("member", (m, req) =>
  capWhatIfPage(db as any, m.league, contractTeam(m, req.body?.team), req.body?.scenario ?? {}),
));
/** The Front Office: every team's books for five seasons with Frank's value, every contract, the free-agent market and the league's totals (409 no_contracts otherwise). */
router.get("/api/hosted/leagues/:id/front-office", isAuthenticated, leagueAction("member", (m) =>
  frontOfficePage(db as any, m.league, { franchiseId: m.mine?.id ?? null, commissioner: m.isCommissioner, userId: m.viewUserId }),
));
/** Front Office what-if { scenario: { cuts?, extensions?, targets? }, team? } on the caller's team (any team for the commissioner). Writes nothing. */
router.post("/api/hosted/leagues/:id/front-office/what-if", isAuthenticated, leagueAction("member", (m, req) =>
  frontOfficeWhatIf(db as any, m.league, contractTeam(m, req.body?.team), req.body?.scenario ?? {}, { franchiseId: m.mine?.id ?? null, commissioner: m.isCommissioner, userId: m.viewUserId }),
));
// ── The Front Office of a keeper or a dynasty league: shared/hosted/frontOfficeKind.ts says which ───────

/** Who is reading a keeper or dynasty Front Office: his team, whether he runs the league, and his account (his own boards' ranks). */
const foKdViewer = (m: Membership, req: any) => ({ franchiseId: m.mine?.id ?? null, commissioner: m.isCommissioner, userId: m.viewUserId ?? req.user.id });
/** The team a what-if reads: any team of the league (it reads rosters, costs and values every member sees, and saves nothing). */
function foKdTeam(m: Membership, asked: unknown): string {
  const fid = typeof asked === "string" && asked ? asked : m.mine?.id;
  if (!fid || !m.franchises.some((f) => f.id === fid)) throw new DraftEngineError("bad_franchise", "no such team in this league");
  return fid;
}
/** A keeper league's Front Office: who every team keeps and what it costs, the draft pool, the picks (409 not_keeper otherwise). */
router.get("/api/hosted/leagues/:id/front-office/keepers", isAuthenticated, leagueAction("member", (m, req) =>
  keeperFrontOfficePage(db as any, m.league, foKdViewer(m, req)),
));
/** One team with a set of keepers ticked { team?, playerIds }: its statement, ranks and dots as they would stand. Writes nothing; Save Keepers is PUT /keepers. */
router.post("/api/hosted/leagues/:id/front-office/keepers/what-if", isAuthenticated, leagueAction("member", (m, req) =>
  keeperFrontOfficeWhatIf(db as any, m.league, foKdTeam(m, req.body?.team), Array.isArray(req.body?.playerIds) ? req.body.playerIds.map(String) : [], foKdViewer(m, req)),
));
/** A dynasty league's Front Office: every roster as assets, seven seasons of Frank's dollars, the rookie picks (409 not_dynasty otherwise). */
router.get("/api/hosted/leagues/:id/front-office/dynasty", isAuthenticated, leagueAction("member", (m, req) =>
  dynastyFrontOfficePage(db as any, m.league, foKdViewer(m, req)),
));
/** A trade or cuts tried on one team { team?, scenario }: both teams priced in Frank's dollars by season. Writes nothing and states no verdict. */
router.post("/api/hosted/leagues/:id/front-office/dynasty/what-if", isAuthenticated, leagueAction("member", (m, req) =>
  dynastyFrontOfficeWhatIf(db as any, m.league, foKdTeam(m, req.body?.team), req.body?.scenario ?? {}, foKdViewer(m, req)),
));
// ── Contract mode, the blind daily Free-Agent Auction (contract rules v2, rule 13; Nov 17 2026) ──────────────────────
// Blind on the server: each call acts for, and reads the bids of, the caller's own team only. There is no ?team= here,
// so the commissioner sees and places no other team's bid.

/** The Free-Agent Auction for the caller: players up for bid with his own bid, his nomination today, closed lots, every team's room. */
router.get("/api/hosted/leagues/:id/contracts/blind-auction", isAuthenticated, leagueAction("member", (m) =>
  blindAuctionRead(db as any, m.league, { franchiseId: m.mine?.id ?? null }),
));
/** Nominate a free agent with the team's bid { playerId, salary, years }: one a team a day while the auction is open. */
router.post("/api/hosted/leagues/:id/contracts/blind-auction/nominate", isAuthenticated, leagueAction("team", (m, req) =>
  nominateBlind(db as any, m.league, m.mine!.id, { playerId: String(req.body?.playerId ?? ""), salary: req.body?.salary, years: req.body?.years }, req.user.id),
));
/** Bid on a player up for bid, or change the team's bid { lotId, salary, years }; { lotId, withdraw: true } takes it back. */
router.post("/api/hosted/leagues/:id/contracts/blind-auction/bid", isAuthenticated, leagueAction("team", (m, req) =>
  req.body?.withdraw === true
    ? withdrawBlindBid(db as any, m.league, m.mine!.id, String(req.body?.lotId ?? ""))
    : placeBlindBid(db as any, m.league, m.mine!.id, { lotId: String(req.body?.lotId ?? ""), salary: req.body?.salary, years: req.body?.years }),
));
/** What dropping a player costs (?player=, ?team= for the commissioner): the penalty for each season left; null outside contract leagues. */
router.get("/api/hosted/leagues/:id/contracts/cut-preview", isAuthenticated, leagueAction("member", async (m, req) => {
  const fid = contractTeam(m, req.query.team);
  const playerId = String(req.query.player ?? "");
  if (!playerId) throw new DraftEngineError("bad_request", "player required");
  return { penalty: (await cutPenaltiesFor(db as any, m.league, fid, [playerId])).get(playerId) ?? null };
}));
/** A player's contract card: his contract, each season's salary with Frank's value, his cut penalty (own team) and history. */
router.get("/api/hosted/leagues/:id/contracts/:playerId/card", isAuthenticated, leagueAction("member", (m, req) =>
  contractCard(db as any, m.league, String(req.params.playerId), { franchiseId: m.mine?.id ?? null, commissioner: m.isCommissioner }),
));

/** The commissioner sets a rostered player's salary for the season. */
router.post("/api/hosted/leagues/:id/contracts/:playerId", isAuthenticated, leagueAction("commissioner", (m, req) =>
  setSalary(db as any, m.league.id, String(req.params.playerId), Number(req.body?.salary), req.user.id),
));

export default router;
