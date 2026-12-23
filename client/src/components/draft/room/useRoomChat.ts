/**
 * Room Chat's data (draft room overhaul, Nov 1 2026): the live room's draft detail, chat, reactions and stream log
 * (useDraftRoom) plus the room's presence, shaped into the feed RoomChat renders. Joins are the managers whose team
 * turns present while this viewer is in the room (teams already here on the first presence poll are not news).
 * Unread counts other managers' messages since the viewer last had the chat in view; the history that loads with
 * the room counts as read.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePresence, type RoomTeam } from "@/components/draft/InTheRoomCard";
import { useAuth } from "@/hooks/use-auth";
import { buildRoomFeed, type FeedChatMessage, type FeedItem, type FeedSelection, type FeedTarget } from "@/lib/mockDraft/roomFeed";
import { hasSlots, type CustomSlot, type RosterSlots } from "@shared/hosted/rosterSlots";
import type { DraftReactionKind, ReactionMap } from "@shared/hosted/draftReactions";
import type { DraftState } from "@shared/mockDraft/types";

/** What Room Chat reads from useDraftRoom (structural, so the component folder never imports the page). */
export interface RoomChatSource {
  data?: {
    draft?: { type?: string; status?: string; draftOrder?: string[]; currentPickNo?: number | null } | null;
    selections?: FeedSelection[];
    franchises?: { id: string; name: string; userId?: string | null }[];
    onClockFranchiseId?: string | null;
    league?: { rosterSlots?: RosterSlots | null; customSlots?: CustomSlot[] | null; quickChat?: string[] | null } | null;
  } | null;
  myIds: string[];
  chat: FeedChatMessage[];
  chatLoaded: boolean;
  sendChat: (body: string) => Promise<unknown>;
  reactions: ReactionMap;
  reactionsReady: boolean;
  react: (kind: DraftReactionKind, targetId: string, emoji: string) => Promise<void>;
  roomLog: { seq: number; type: string; at: string }[];
}

export interface RoomChatModel {
  items: FeedItem[];
  /** Every team in draft order with its manager and whether the room is open there (the "N Here" list); empty before presence loads. */
  teams: RoomTeam[];
  /** Teams whose manager has the room open; null before presence loads. */
  here: number | null;
  /** A public room's Quick Chat presets (they replace the input); null where chat is free text. */
  quickChat: string[] | null;
  /** Reactions are on (migration 0117 applied). */
  reactionsReady: boolean;
  unread: number;
  send: (body: string) => void;
  react: (target: FeedTarget, emoji: string) => void;
  /** The viewer has the chat in view: everything so far is read. */
  seen: () => void;
}

export function useRoomChat(r: RoomChatSource, opts: { draftId: string; board: DraftState | null }): RoomChatModel {
  const { user } = useAuth();
  const me = user?.id ?? null;
  const teams = usePresence(opts.draftId, true);
  const myKey = r.myIds.join(",");

  const firstSeen = useRef<Set<string> | null>(null);
  const [joins, setJoins] = useState<{ franchiseId: string; at: number }[]>([]);
  useEffect(() => {
    if (!teams.length) return;
    const present = teams.filter((t) => t.present).map((t) => t.franchiseId);
    if (!firstSeen.current) { firstSeen.current = new Set(present); return; }
    const seenSet = firstSeen.current;
    const fresh = present.filter((fid) => !seenSet.has(fid));
    if (!fresh.length) return;
    for (const fid of fresh) seenSet.add(fid);
    const mine = new Set(myKey.split(","));
    const at = Date.now();
    const shown = fresh.filter((fid) => !mine.has(fid));
    if (shown.length) setJoins((j) => [...j, ...shown.map((franchiseId) => ({ franchiseId, at }))]);
  }, [teams, myKey]);

  const managers = useMemo(() => new Map(teams.map((t) => [t.franchiseId, t.manager])), [teams]);
  const here = teams.length ? teams.filter((t) => t.present).length : null;

  const detail = r.data;
  const d = detail?.draft ?? null;
  const slots = detail?.league?.rosterSlots ?? null;
  const items = useMemo(() => buildRoomFeed({
    board: opts.board,
    selections: detail?.selections ?? [],
    franchises: detail?.franchises ?? [],
    order: d?.draftOrder ?? [],
    managers,
    myIds: r.myIds,
    messages: r.chat,
    roomLog: r.roomLog,
    joins,
    status: d?.status,
    onClock: detail?.onClockFranchiseId && d?.currentPickNo ? { franchiseId: detail.onClockFranchiseId, pickNo: d.currentPickNo } : null,
    fills: d?.type === "startup" && hasSlots(slots) ? { slots: slots!, custom: detail?.league?.customSlots ?? [] } : null,
    reactions: r.reactionsReady ? r.reactions : null,
    me,
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [opts.board, detail, managers, myKey, r.chat, r.roomLog, joins, r.reactionsReady, r.reactions, me]);

  // Unread: other managers' messages (not FanRanked's lines) past the count the viewer has seen.
  const theirs = useMemo(() => r.chat.filter((m) => m.userId !== "system" && m.userId !== me).length, [r.chat, me]);
  const [read, setRead] = useState<number | null>(null);
  // The history that loads with the room is read: the first count once the chat list is in (set while rendering,
  // guarded, so it lands before the first badge paints).
  if (read == null && r.chatLoaded) setRead(theirs);
  const seen = useCallback(() => setRead(theirs), [theirs]);
  const unread = read == null ? 0 : Math.max(0, theirs - read);

  // useDraftRoom hands in fresh functions every render; the model keeps one of each so RoomChat skips those renders.
  const calls = useRef({ sendChat: r.sendChat, react: r.react });
  useEffect(() => { calls.current = { sendChat: r.sendChat, react: r.react }; });
  const send = useCallback((body: string) => { void calls.current.sendChat(body); }, []);
  const react = useCallback((t: FeedTarget, emoji: string) => { void calls.current.react(t.kind, t.id, emoji); }, []);
  const quickChat = Array.isArray(detail?.league?.quickChat) ? detail!.league!.quickChat! : null;

  return useMemo(() => ({ items, teams, here, quickChat, reactionsReady: r.reactionsReady, unread, send, react, seen }),
    [items, teams, here, quickChat, r.reactionsReady, unread, send, react, seen]);
}
