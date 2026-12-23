import { test } from "node:test";
import assert from "node:assert/strict";
import { setPrivateNote, writeLeagueNote } from "./playerNotes";
import { DraftEngineError } from "../core/errors";
import { PLAYER_ID_MAX } from "../../../shared/normalizeName";

const code = async (p: Promise<unknown>) => { try { await p; return null; } catch (e) { return e instanceof DraftEngineError ? e.code : String(e); } };

test("a note's player id longer than PLAYER_ID_MAX is refused before the league's settings are touched", async () => {
  const noDb: any = new Proxy({}, { get: () => { throw new Error("read the database"); } });
  const long = "x".repeat(PLAYER_ID_MAX + 1);
  assert.equal(await code(setPrivateNote(noDb, "lg", "u1", long, "a note")), "bad_request");
  assert.equal(await code(writeLeagueNote(noDb, { id: "lg", settings: {} }, { userId: "u1", name: "A", isCommissioner: true }, long, { text: "a note" })), "bad_request");
  assert.equal(await code(setPrivateNote(noDb, "lg", "u1", "  ", "a note")), "bad_request");
});
