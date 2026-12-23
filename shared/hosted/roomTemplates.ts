// On their own so the league listings the home page shows can read them without publicRooms.ts's imports.
/**
 * The room templates FanRanked opens rooms from, by key: the name a new room takes, its draft, and how many of its
 * rooms are kept filling at once. Both play the same season;
 * they differ only in the draft. A slow room drafts over days from 1 PM Eastern the day after it fills; an Express
 * room drafts live, a minute a pick, from 8 PM Eastern the day after it fills.
 */
export const ROOM_TEMPLATES = Object.freeze({
  best_ball_40: { name: "Best Ball 40", express: false, startsAt: "13:00", keepOpen: 2 },
  best_ball_40_express: { name: "Best Ball 40 Express", express: true, startsAt: "20:00", keepOpen: 1 },
});
export type RoomTemplate = keyof typeof ROOM_TEMPLATES;

/** What a room's draft says until its last seat fills and it has a start (E1): the lobby, the listings and the invite. */
export const ROOM_WHEN_FULL = "Drafts when full";
