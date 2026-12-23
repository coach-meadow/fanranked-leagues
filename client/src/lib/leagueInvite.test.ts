import test from "node:test";
import assert from "node:assert/strict";
import { inviteTarget, platformOf } from "./leagueInvite";

test("a bare code joins", () => {
  assert.equal(inviteTarget("  pd-3pm-a1b2 "), "/leagues/join/pd-3pm-a1b2");
});

test("a full invite link or claim link opens that page", () => {
  assert.equal(inviteTarget("https://league.example.com/leagues/join/abc123?ref=x"), "/leagues/join/abc123");
  assert.equal(inviteTarget("fanranked.com/leagues/claim/tok_9Z#top"), "/leagues/claim/tok_9Z");
  assert.equal(inviteTarget("/leagues/JOIN/Code77"), "/leagues/join/Code77");
});

test("anything else is refused", () => {
  assert.equal(inviteTarget(""), null);
  assert.equal(inviteTarget("ab"), null);
  assert.equal(inviteTarget("https://league.example.com/leagues/market"), null);
  assert.equal(inviteTarget("my friend's league"), null);
});

test("a platform league link is recognized, a Fantasy Baseball Leagues link or bare code is not", () => {
  assert.equal(platformOf("https://www.fantrax.com/fantasy/league/abc123xyz/home"), "Fantrax");
  assert.equal(platformOf("baseball.fantasysports.yahoo.com/b1/12345"), "Yahoo");
  assert.equal(platformOf("https://fantasy.espn.com/baseball/league?leagueId=1"), "ESPN");
  assert.equal(platformOf("https://ottoneu.fangraphs.com/1234/home"), "Ottoneu");
  assert.equal(platformOf("https://www.fangraphs.com/players/1234"), null);
  assert.equal(platformOf("https://league.example.com/leagues/join/abc123"), null);
  assert.equal(platformOf("pd-3pm-a1b2"), null);
  assert.equal(platformOf("fantrax.com.evil.io"), null);
});
