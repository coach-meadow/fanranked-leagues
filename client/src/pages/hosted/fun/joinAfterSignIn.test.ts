/**
 * A Join, Take <team> or hand-off press made signed out finishes by itself once the visitor is back signed in, and
 * lands them in the league. The press rides in sessionStorage
 * through the sign-in (useSignInThen's mark); these pin what the page does with it when it comes back.
 */
import { test, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";

// The hook's own imports are not under test, and the Supabase client reads Vite's env at import.
mock.module("../../../hooks/use-auth.ts", { namedExports: { useAuth: () => ({ user: null, isLoading: false }) } });
mock.module("../../../components/auth/SignInDialog.tsx", { namedExports: { SignInDialog: () => null } });
const { readMark, writeMark, PRESS_LIFE_MS } = await import("../../../hooks/use-sign-in-then");
const { JOIN_AFTER_SIGN_IN, HANDOFF_AFTER_SIGN_IN, joinPress, joinReturnStep, leaguePathAfterJoin, handoffReturnStep } = await import("./joinAfterSignIn");
type JoinPress = import("./joinAfterSignIn").JoinPress;
type HandoffPress = import("./joinAfterSignIn").HandoffPress;

beforeEach(() => {
  const map = new Map<string, string>();
  const store = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, String(v)), removeItem: (k: string) => void map.delete(k) };
  Object.defineProperty(globalThis, "sessionStorage", { value: store, configurable: true, writable: true });
});

const NOW = Date.parse("2026-11-28T18:00:00Z");
const open = { code: "abc123", claim: false, mine: false, canJoin: true };

test("a join press made signed out comes back with the team picked and any name typed, and is sent once signed in", () => {
  const press = joinPress("abc123", false, "f7", "  Bronx Bombers  ");
  assert.deepEqual(press, { code: "abc123", claim: false, franchiseId: "f7", teamName: "Bronx Bombers" });
  writeMark(JOIN_AFTER_SIGN_IN, press, NOW);
  const back = readMark<JoinPress>(JOIN_AFTER_SIGN_IN, NOW + 3 * 60_000);
  assert.deepEqual(back, press, "survives Google's round trip and the sign-up page");
  assert.equal(joinReturnStep(back, open), "join");
});

test("no team picked and no name typed: the page's own choice and the server's default name", () => {
  assert.deepEqual(joinPress("abc123", false, "", ""), { code: "abc123", claim: false, franchiseId: null, teamName: "" });
  assert.deepEqual(joinPress("abc123", false, undefined, "   "), { code: "abc123", claim: false, franchiseId: null, teamName: "" });
});

test("a claim link's press finishes the claim, and only the claim", () => {
  const press = joinPress("tok9", true, null, "");
  assert.equal(joinReturnStep(press, { code: "tok9", claim: true, mine: false, canJoin: true }), "join");
  assert.equal(joinReturnStep(press, { code: "tok9", claim: false, mine: false, canJoin: true }), "stay", "an invite code that happens to match is not the claim");
});

test("the press is token-specific: another invite's press is never acted on", () => {
  const press = joinPress("other-league", false, "f1", "");
  assert.equal(joinReturnStep(press, open), "stay");
  assert.equal(joinReturnStep(null, open), "stay", "no press, nothing happens");
});

test("a refusal on return stays on screen: nothing is sent and nothing retries", () => {
  const press = joinPress("abc123", false, null, "");
  // The league filled meanwhile, the draft started, or the link now seats nobody: the page shows why.
  assert.equal(joinReturnStep(press, { ...open, canJoin: false }), "stay");
});

test("already in the league: straight to the league, no second join", () => {
  assert.equal(joinReturnStep(joinPress("abc123", false, null, ""), { ...open, mine: true, canJoin: false }), "open");
});

test("the mark is cleared once used, and a stale one does not fire", () => {
  writeMark(JOIN_AFTER_SIGN_IN, joinPress("abc123", false, null, ""), NOW);
  assert.equal(readMark(JOIN_AFTER_SIGN_IN, NOW + PRESS_LIFE_MS + 1), null, "a press from a visit long ago");
  sessionStorage.removeItem(JOIN_AFTER_SIGN_IN); // what useSignInThen does as the page opens and as it fires
  assert.equal(readMark(JOIN_AFTER_SIGN_IN, NOW), null);
});

test("a join lands in the league, on the new team, with the league's welcome for a new member", () => {
  assert.equal(leaguePathAfterJoin({ id: "uuid-1", number: 2600087 }, { leagueNumber: 2600087, leagueId: "uuid-1" }), "/leagues/fun/2600087?welcome=1");
  assert.equal(leaguePathAfterJoin({ id: "uuid-1", number: null }, { leagueNumber: null, leagueId: "uuid-1" }), "/leagues/fun/uuid-1?welcome=1");
  assert.equal(leaguePathAfterJoin({ id: "uuid-1", number: 2600087 }, { leagueNumber: 2600087, already: true }), "/leagues/fun/2600087", "already in: no welcome");
  assert.equal(leaguePathAfterJoin({ id: "uuid-1", path: "/football/playoffs/leagues/12" }, {}), "/football/playoffs/leagues/12?welcome=1", "a league with its own page keeps it");
});

test("a hand-off press takes the team picked before signing in, for this link only, and never for its sender", () => {
  const press: HandoffPress = { token: "h1", franchiseId: "f3" };
  writeMark(HANDOFF_AFTER_SIGN_IN, press, NOW);
  const back = readMark<HandoffPress>(HANDOFF_AFTER_SIGN_IN, NOW + 60_000);
  assert.deepEqual(back, press);
  assert.equal(handoffReturnStep(back, { token: "h1", sender: false }), "take");
  assert.equal(handoffReturnStep(back, { token: "h2", sender: false }), "stay");
  assert.equal(handoffReturnStep(back, { token: "h1", sender: true }), "stay", "the page says it is their own link instead");
  assert.equal(handoffReturnStep(null, { token: "h1", sender: false }), "stay");
});
