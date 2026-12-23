import { test } from "node:test";
import assert from "node:assert/strict";
import { CHAT_LANGUAGE_REFUSED, chatLanguageProblem, findBannedInChat, findProfanity, isClean, languageProblem } from "./profanity";
import { NAME_MIN, nameTooShort } from "./names";

test("profanity: catches plain, spaced, and leetspeak forms", () => {
  assert.equal(findProfanity("The Shit Show"), "shit");
  assert.equal(findProfanity("s h i t heads"), "shit");
  assert.equal(findProfanity("Sh1t Kings"), "shit");
  assert.equal(findProfanity("F*ck the Yankees".replace("*", "u")), "fuck");
  assert.equal(findProfanity("N1gg@s"), "nigga");
  assert.equal(findProfanity("Big Cum Bros"), "cum");
});

test("profanity: leaves clean names alone, including substrings of short words", () => {
  for (const ok of ["Bass Masters", "Cumulative Effect", "Scunthorpe United", "Dickinson Devils", "Assassins of Swing", "Classic Hitters", "Cocktail Hour", "Titsworth Tigers"]) {
    assert.equal(isClean(ok), true, ok);
  }
  assert.equal(isClean(""), true);
});

test("languageProblem words the refusal for what was named, or is null for clean text", () => {
  assert.equal(languageProblem("Shit League", "That league name"), "That league name contains language that is not allowed on Fantasy Baseball Leagues.");
  assert.equal(languageProblem("Bass Masters", "That team name"), null);
});

test("nameTooShort names the one minimum for league and team names", () => {
  assert.equal(nameTooShort("League"), `League name needs at least ${NAME_MIN} characters`);
  assert.equal(nameTooShort("Team"), "Team name needs at least 2 characters");
});

// ── Chat ──

test("chat: slurs and sexual violence are refused, with the friendly line", () => {
  for (const text of ["you faggot", "what a retard", "that trade was rape", "he's a pedophile", "nigger", "nice team, kike... no wait, tranny"]) {
    assert.ok(findBannedInChat(text), text);
  }
  assert.equal(chatLanguageProblem("go rape yourself"), CHAT_LANGUAGE_REFUSED);
  assert.ok(!CHAT_LANGUAGE_REFUSED.includes("\u2014"), "no em dash in UI copy");
});

test("chat: the forms a whole-word match would miss", () => {
  for (const text of ["we got raped this week", "raping the waiver wire", "he was molested", "molesters", "the rapists", "fags", "trannies", "pedos", "paedophile", "niggas"]) {
    assert.ok(findBannedInChat(text), text);
  }
});

test("chat: leetspeak, odd case and spaced-out letters do not get through", () => {
  for (const text of ["F4GGOT", "r4pe", "r@pist", "n1gger", "f a g g o t", "n.i.g.g.e.r", "R-A-P-E"]) {
    assert.ok(findBannedInChat(text), text);
  }
});

test("chat: a sentence's punctuation is punctuation, not leetspeak", () => {
  for (const text of ["you fag!", "you fag!!!", "(fag)", "\"rape\"", "faggot?", "rape.", "@fag", "fag$"]) {
    assert.ok(findBannedInChat(text), text);
  }
});

test("chat: whole words only, so names and ordinary words pass", () => {
  for (const text of ["Scunthorpe United", "my therapist says trade him", "grapes", "drape", "Sam Coonrod", "Spicer", "Fagan", "Dykstra", "raccoon", "Cockrell and Hancock", "retardant", "trapeze", "speedo", "cocoon", "tycoon"]) {
    assert.equal(findBannedInChat(text), null, text);
  }
});

test("chat: ordinary swearing and fantasy trash talk stay", () => {
  for (const text of ["fuck you, your bullpen is shit", "you dumbass, that trade is bullshit", "asshole move dropping him", "your team sucks ass", "I'm going to destroy you", "you got killed this week", "bitch please", "suck it", "what a bastard"]) {
    assert.equal(chatLanguageProblem(text), null, text);
  }
});

test("chat: words with a clean baseball life stay, though a name still refuses them", () => {
  for (const text of ["Kike Hernandez hit two homers", "Kik\u00e9 is heating up", "took a beaner to the ribs", "there's a chink in his armor"]) {
    assert.equal(findBannedInChat(text), null, text);
  }
  assert.ok(findProfanity("Kike Hernandez"), "names keep the longer list");
});

test("chat: nothing to read is clean", () => {
  assert.equal(findBannedInChat(""), null);
  assert.equal(findBannedInChat("   "), null);
  assert.equal(findBannedInChat("\ud83d\udd25\ud83d\udd25"), null);
  assert.equal(findBannedInChat("[image] https://cdn.example.com/a/b.png"), null);
});

test("names: splitting the list changed nothing", () => {
  assert.equal(findProfanity("Scunthorpe"), null);
  assert.equal(findProfanity("Rapist Kings"), "rapist");
  assert.equal(findProfanity("Beaner Ball"), "beaner");
  assert.equal(findProfanity("Shit Show"), "shit");
});
