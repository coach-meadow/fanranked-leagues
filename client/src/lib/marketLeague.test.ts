import test from "node:test";
import assert from "node:assert/strict";
import { clockText, draftText, scoringText, roundsOf, countdownText, whenText, draftsWhen, roomDraftLine, sortMarket, openRooms, marketFormat, joinHref, openNow, hasOpening, leagueGroupOf, groupFromParam, groupParam, seatsText, fillOf, cardFacts, pageOf, whenLine, promoLine, type MarketRow } from "./marketLeague";

const row = (o: Partial<MarketRow>): MarketRow => ({ id: "x", number: 1, name: "L", kind: "playoff_draft", seasonYear: 2026, state: "predraft", teamCount: 10, members: 0, openSeats: 10, orphans: 0, blurb: "", summary: [], ...o });

test("draft cell words", () => {
  assert.equal(clockText(60), "1 min");
  assert.equal(clockText(90), "90 sec");
  assert.equal(draftText(row({ draftMode: "live", pickClockSeconds: 60 })), "Live, 1 min");
  assert.equal(draftText(row({ draftMode: "slow" })), "Slow");
  assert.equal(draftText(row({ kind: "one_and_done" })), "No draft");
  assert.equal(draftText(row({ draftMode: null, draftAt: null })), "No draft");
  assert.equal(draftText(row({})), "Not set");
});

test("scoring and rounds come from the summary", () => {
  assert.equal(scoringText(row({ summary: ["Roto 5x5 with 10 categories.", "12 teams."] })), "Roto 5x5 with 10 categories");
  assert.equal(scoringText(row({ summary: ["Rotisserie with 10 categories.", "12 teams."] })), "Rotisserie with 10 categories");
  assert.equal(scoringText(row({ summary: ["10 teams."] })), "Points");
  assert.equal(roundsOf(row({ summary: ["Points.", "10 teams.", "10 roster spots."] })), 10);
});

test("time cell", () => {
  const now = new Date("2026-09-28T14:02:00");
  assert.equal(countdownText(58 * 60_000), "In 58 minutes");
  assert.deepEqual(whenText("2026-09-28T15:00:00", now), { text: "In 58 minutes", soon: true });
  assert.equal(whenText("2026-09-28T18:00:00", now)?.soon, false);
  assert.match(whenText("2026-09-28T18:00:00", now)!.text, /^Today, /);
  assert.match(whenText("2026-09-29T18:00:00", now)!.text, /^Tomorrow, /);
  assert.equal(whenText(null, now), null);
});

test("sort: soonest draft, then open seats", () => {
  const out = sortMarket([row({ id: "a", openSeats: 2 }), row({ id: "b", draftAt: "2026-09-28T19:00:00Z" }), row({ id: "c", draftAt: "2026-09-28T18:00:00Z" }), row({ id: "d", openSeats: 5 })]);
  assert.deepEqual(out.map((r) => r.id), ["c", "b", "d", "a"]);
});

test("Open Now: Fantasy Baseball Leagues's pinned pool then soonest draft, members fullest first, nothing full, closed or mine", () => {
  const now = new Date("2026-09-28T14:00:00Z");
  const rows = [
    row({ id: "user", draftAt: "2026-09-28T15:00:00Z", members: 2 }),
    row({ id: "user9", kind: "dynasty", members: 9, openSeats: 1 }),
    row({ id: "fr7", hostedBy: "fanranked", draftAt: "2026-09-28T19:00:00Z" }),
    row({ id: "fr5", hostedBy: "fanranked", draftAt: "2026-09-28T17:00:00Z" }),
    row({ id: "full", hostedBy: "fanranked", openSeats: 0, draftAt: "2026-09-28T14:30:00Z" }),
    row({ id: "pool", kind: "one_and_done", hostedBy: "fanranked", openSeats: 0, entryOpen: true, featured: true, sitePool: true, members: 900 }),
    row({ id: "shut", kind: "one_and_done", hostedBy: "fanranked", openSeats: 0, entryOpen: true, entries: { firstDay: "2026-09-27", closesAt: null, closed: true } }),
  ];
  const o = openNow(rows, now);
  assert.deepEqual(o.fanranked.rows.map((r) => r.id), ["pool", "fr5"]);
  assert.equal(o.fanranked.count, 3);
  assert.deepEqual(o.members.rows.map((r) => r.id), ["user9", "user"]);
  assert.deepEqual(openNow(rows, now, new Set(["pool", "user9"])).fanranked.rows.map((r) => r.id), ["fr5", "fr7"]);
  assert.equal(o.rooms.count, 0);
  assert.equal(hasOpening(rows[4]), false);
  assert.equal(hasOpening(rows[6]), false);
});

test("league groups: a room, else Fantasy Baseball Leagues's own, else a member's; the ?type= round-trips", () => {
  assert.equal(leagueGroupOf(row({ room: { template: "best_ball_40", name: "", express: false, state: "open", draftAt: null } })), "rooms");
  assert.equal(leagueGroupOf(row({ hostedBy: "fanranked" })), "fanranked");
  assert.equal(leagueGroupOf(row({})), "members");
  for (const g of ["rooms", "fanranked", "members"] as const) assert.equal(groupFromParam(groupParam(g)), g);
  assert.equal(groupFromParam("nope"), null);
  assert.equal(groupFromParam(null), null);
});

test("join goes by invite, open teams by the public page", () => {
  assert.equal(joinHref(row({ inviteCode: "abc" })), "/leagues/join/abc");
  assert.equal(joinHref(row({ inviteCode: "abc", orphans: 1 })), "/leagues/public/x");
  assert.equal(joinHref(row({})), "/leagues/public/x");
});

test("drafts-when line: lower-cases the day word, keeps Drafting now", () => {
  const now = new Date("2026-09-28T14:02:00");
  assert.deepEqual(draftsWhen("2026-09-28T15:00:00", now), { text: "Drafts in 58 minutes", soon: true });
  assert.match(draftsWhen("2026-09-29T18:00:00", now)!.text, /^Drafts tomorrow, /);
  assert.equal(draftsWhen("2026-09-28T14:00:00", now)?.text, "Drafting now");
  assert.equal(draftsWhen(null, now), null);
});

test("Best Ball Rooms: per template, the open room nearest to full the member is not in (E1)", () => {
  const room = (template: "best_ball_40" | "best_ball_40_express", state = "open") => ({ template, name: "", express: template !== "best_ball_40", state: state as any, draftAt: null });
  const rows = [
    row({ id: "slow3", kind: "dynasty", format: "best_ball", members: 3, openSeats: 9, room: room("best_ball_40") }),
    row({ id: "slow8", kind: "dynasty", format: "best_ball", members: 8, openSeats: 4, room: room("best_ball_40") }),
    row({ id: "slowFull", kind: "dynasty", format: "best_ball", members: 12, openSeats: 0, room: room("best_ball_40", "scheduled") }),
    row({ id: "exp1", kind: "dynasty", format: "best_ball", members: 1, openSeats: 11, room: room("best_ball_40_express") }),
    row({ id: "bb", kind: "dynasty", format: "best_ball", members: 11, openSeats: 1 }),
  ];
  assert.deepEqual(openRooms(rows).map((r) => r.id), ["slow8", "exp1"]);
  assert.deepEqual(openRooms(rows, new Set(["slow8", "exp1"])).map((r) => r.id), ["slow3"]);
  assert.deepEqual(openRooms([]), []);
  // A room plays best ball; its kind says dynasty.
  assert.equal(marketFormat(rows[0]), "best_ball");
  assert.equal(marketFormat(row({})), "playoff_draft");
});

test("roomDraftLine: drafts when full while open, its start once set, then drafting and drafted; nothing once closed (E1)", () => {
  const now = new Date("2026-12-01T12:00:00");
  const room = (state: any, draftAt: string | null = null) => ({ template: "best_ball_40" as const, name: "Best Ball 40", express: false, state, draftAt });
  assert.equal(roomDraftLine(room("open"), now), "Drafts when full");
  assert.match(roomDraftLine(room("scheduled", "2026-12-02T13:00:00"), now)!, /^Drafts tomorrow, /);
  assert.equal(roomDraftLine(room("drafting", "2026-12-01T10:00:00"), now), "Drafting now");
  assert.equal(roomDraftLine(room("drafted", "2026-11-28T13:00:00"), now), "Drafted");
  assert.equal(roomDraftLine(room("closed"), now), null);
  assert.equal(roomDraftLine(room("full"), now), null);
});

test("card words: seats, fill, facts and where a card opens", () => {
  const room = { template: "best_ball_40" as const, name: "Best Ball 40", express: false, state: "open" as const, draftAt: null };
  const r = row({ kind: "dynasty", format: "best_ball", teamCount: 12, members: 9, openSeats: 3, draftMode: "slow", hostedBy: "fanranked", summary: ["Points."], room, inviteCode: "ABC" });
  assert.equal(seatsText(r), "9 of 12 seats");
  assert.equal(fillOf(r), 0.75);
  assert.equal(cardFacts(r), "Points · 12 teams · Slow draft · Run by Fantasy Baseball Leagues");
  assert.equal(cardFacts(row({ draftMode: "live", pickClockSeconds: 60 })), "Points · 10 teams · Live draft, 1 min picks");
  // The Grand Prize line ends the facts when the server sent it on; off or absent (not shown to this viewer) adds nothing.
  assert.equal(cardFacts({ ...r, grandPrize: { on: true, line: "Eligible for the Fantasy Baseball Leagues 2027 Open" } }), "Points · 12 teams · Slow draft · Run by Fantasy Baseball Leagues · Eligible for the Fantasy Baseball Leagues 2027 Open");
  assert.equal(cardFacts({ ...r, grandPrize: { on: false, line: "Only redraft leagues and public Best Ball rooms enter the Open." } }), "Points · 12 teams · Slow draft · Run by Fantasy Baseball Leagues");
  assert.equal(cardFacts({ ...r, grandPrize: null }), "Points · 12 teams · Slow draft · Run by Fantasy Baseball Leagues");
  assert.equal(pageOf(r), "/leagues/join/ABC");
  assert.equal(pageOf(row({ inviteCode: "XYZ" })), "/leagues/public/x");
  assert.equal(whenLine(r, new Date())?.text, "Drafts when full");
  const pool = row({ kind: "one_and_done", entryOpen: true, members: 900, openSeats: 0 });
  assert.equal(seatsText(pool), "900 in");
  assert.equal(fillOf(pool), null);
  assert.equal(seatsText(row({ openSeats: 0, members: 10 })), "Full");
  assert.equal(seatsText(row({ orphans: 2 })), "2 open teams");
  assert.equal(promoLine(row({ members: 40, promo: { prizeText: "$100", threshold: 100 } })), "$100 to first place if 100 join (40 so far).");
});
