/**
 * Draft engine: server-authoritative state machine over the hosted_* tables. All mutations run in transactions,
 * append to the sequence-numbered event log (hosted_draft_events) that the realtime layer fans out, and are
 * idempotent where retries are possible (FR-DFT-7).
 *
 * The db handle is injected so tests run the identical code against pglite (server/hosted/testDb.ts) while prod uses
 * the app's Postgres.
 *
 * This is the door the routes, the app, the clock worker and the tests use. The parts, each importing only the ones
 * above it: draftEvents, draftTaken, draftClock, draftPickOwners, draftKeeperSeats, draftChoices, draftMoves, then
 * what is done to a draft: draftOpening, draftPicks, draftClockTools, draftUndo, draftSeatSwap, draftAuto,
 * draftTradedPicks, draftChatWrites, draftPasses, draftPickEntry.
 */
// HostedDb and DraftEngineError live in the leaf modules under ./core.
export type { HostedDb } from "./core/db";
export { DraftEngineError } from "./core/errors";
export {
  lockDraftRow, lockLeagueDraftRows, PICK_RACE_MESSAGE, draftErrorResponse, nextEventSeq, appendEvent,
  setDraftMirrorDb, postSystemLine, eventsSince, latestEventSeq,
} from "./draftEvents";
export { type TakenTracker } from "./draftTaken";
export { supersedeClockNotices, type DraftRoomPresence, setDraftRoomPresence } from "./draftClock";
export {
  ownerForPick, equalRosterTradeProblem, totalPicksOf, pickOwnersFor, pickRowsFor, markDraftPicksUsed, pickNoInRound,
  picksHeldByRound,
} from "./draftPickOwners";
export {
  keeperDeclarationOrder, seatedKeepers, keptRosterRows, keeperRoundsProblemFor, largestRosterOf,
  keepersOverPicksLine,
} from "./draftKeeperSeats";
export {
  type DraftLegality, setDraftLegality, type DraftPoolCheck, setDraftPoolCheck, poolCheckFor, legalCandidates,
  legalRanked, canonicalAutopick,
} from "./draftChoices";
export { type DraftRoomLines, setDraftRoomLines } from "./draftMoves";
export { startDraft } from "./draftOpening";
export { type ApplyPickInput, applyPick, sendPhonePick, answerPhonePick, expireCurrentPick } from "./draftPicks";
export {
  extendClocksAfterRestart, extendCurrentPick, pauseDraft, resumeDraft, setDraftPickClock, setActiveDraftClock,
} from "./draftClockTools";
export {
  PICK_PLAYER_MOVED, reopenDraftRosters, rostersFilledFor, UNDO_MOVED_MESSAGE, type UndoTarget, assertUndoTarget,
  assertFinishedUndoOpen, undoLastPick,
} from "./draftUndo";
export { SEAT_SWAP_MID_ROUND, swapDraftSeats } from "./draftSeatSwap";
export {
  setQueue, setAutoDraft, lateClaimLine, lateClaimTakesClock, autodraftEveryTeam, runAutomatedDraft,
} from "./draftAuto";
export { reassignClockAfterPickTrade, announcePicksTraded } from "./draftTradedPicks";
export { postChatMessage, removeChatMessage } from "./draftChatWrites";
export { passEndsDraft, passPick, putTeamBackIn, makeOwedPick, autoFillOwedPick, forfeitOwedPick } from "./draftPasses";
export { type OfflinePickInput, enterPickAt, clearPickAt } from "./draftPickEntry";
