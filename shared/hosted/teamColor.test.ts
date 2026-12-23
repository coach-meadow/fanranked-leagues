import { test } from "node:test";
import assert from "node:assert/strict";
import { TEAM_COLOR_SWATCHES, normalizeTeamColor, readTeamColorInput, teamColorTokens } from "./teamColor";
import { contrastRatio } from "./franchiseColors";

const LIGHT_GREEN = "hsl(100 45% 72%)";
const INK = "#1C3554";
const GREEN = "#3E8A28";

test("team color format: #RRGGBB in any case is stored uppercase; anything else is not a color", () => {
  assert.equal(normalizeTeamColor("#1c3554"), "#1C3554");
  assert.equal(normalizeTeamColor("1c3554"), "#1C3554", "the # is optional");
  assert.equal(normalizeTeamColor("  #E81828 "), "#E81828", "outer spaces ignored");
  for (const bad of ["#123", "#12345", "#1234567", "#GGGGGG", "red", "", "rgb(0,0,0)", null, undefined, 0x1c3554, {}]) {
    assert.equal(normalizeTeamColor(bad), null, `${String(bad)} is not a color`);
  }
});

test("team color write: a hex sets, null or empty clears, anything else is refused", () => {
  assert.deepEqual(readTeamColorInput("#abcdef"), { ok: true, color: "#ABCDEF" });
  assert.deepEqual(readTeamColorInput(null), { ok: true, color: null });
  assert.deepEqual(readTeamColorInput(""), { ok: true, color: null });
  for (const bad of [undefined, "blue", "#12", 42]) assert.equal(readTeamColorInput(bad).ok, false, `${String(bad)} refused`);
});

test("team color tokens: no color keeps the plain block", () => {
  assert.equal(teamColorTokens(null), null);
  assert.equal(teamColorTokens(undefined), null);
  assert.equal(teamColorTokens(""), null);
  assert.equal(teamColorTokens("not a color"), null);
});

test("team color tokens: a dark blue takes white text and a light green accent", () => {
  const t = teamColorTokens("#0C2340")!; // Yankees
  assert.deepEqual(t, {
    bg: "#0C2340", fg: "#FFFFFF", sub: "rgba(255,255,255,0.75)", accent: LIGHT_GREEN,
    avatarBg: "rgba(255,255,255,0.16)", line: "#0C2340", buttonLine: "rgba(255,255,255,0.3)", hover: "rgba(255,255,255,0.1)",
  });
  assert.equal(teamColorTokens("#262B33")!.accent, LIGHT_GREEN, "charcoal is a gray: light green");
  assert.equal(teamColorTokens("#005C5C")!.accent, LIGHT_GREEN, "teal reads as a blue");
  assert.equal(teamColorTokens("#0c2340")!.bg, "#0C2340", "lowercase input fills with the stored form");
});

test("team color tokens: a light color takes navy text and the Fantasy Baseball Leagues green accent, navy when green reads poorly", () => {
  const t = teamColorTokens("#E8ECF1")!; // Light Gray
  assert.deepEqual(t, {
    bg: "#E8ECF1", fg: INK, sub: "hsl(215 25% 35%)", accent: GREEN,
    avatarBg: INK, line: "rgba(28,53,84,0.14)", buttonLine: "rgba(28,53,84,0.22)", hover: "rgba(28,53,84,0.07)",
  });
  assert.ok(contrastRatio(GREEN, "#FFC52F") < 3);
  assert.equal(teamColorTokens("#FFC52F")!.accent, INK, "green on Brewers gold is under 3:1, so navy");
  assert.equal(teamColorTokens("#FFC52F")!.fg, INK);
  assert.equal(teamColorTokens("#9BE07A")!.accent, INK, "a light green fill never takes a green accent");
});

test("team color tokens: greens, reds, oranges and browns take a white accent on white text", () => {
  const green = teamColorTokens("#3E8A28")!; // FanRanked Green
  assert.equal(green.fg, "#FFFFFF");
  assert.equal(green.accent, "#FFFFFF", "no green points on a green fill");
  assert.equal(teamColorTokens("#E81828")!.accent, "#FFFFFF", "Phillies red");
  assert.equal(teamColorTokens("#FD5A1E")!.accent, "#FFFFFF", "Giants orange");
  assert.equal(teamColorTokens("#2F241D")!.accent, "#FFFFFF", "Padres brown");
});

test("team color tokens: every swatch's name text reads at 3:1 or better", () => {
  for (const s of TEAM_COLOR_SWATCHES) {
    if (!s.hex) continue;
    const t = teamColorTokens(s.hex)!;
    assert.ok(contrastRatio(t.fg, s.hex) >= 3, `${s.name}: ${t.fg} on ${s.hex}`);
  }
});
