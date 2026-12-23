/**
 * The chat stream (usability plan piece 5): league chat messages and the
 * message board's threads and polls in one list, oldest first. Pure so the
 * ordering is testable.
 */
export type StreamMsg = { id: string; userId: string; displayName: string | null; body: string; createdAt: string; source?: string; /** Written in Discord by a member no team is matched to (decided on the server). */ unmatched?: boolean; /** The line a reply answers (chat channels), when it is still there. */ replyTo?: { id: string; displayName: string | null; body: string } | null };
export type StreamExtra = { id: string; at: string; title: string; sub?: string; poll?: any; pinned?: boolean; replies?: number };
export type StreamItem = { kind: "msg"; at: string; m: StreamMsg } | { kind: "thread"; at: string; x: StreamExtra };

export function mergeStream(messages: StreamMsg[], extras: StreamExtra[]): StreamItem[] {
  const items: StreamItem[] = [
    ...messages.map((m) => ({ kind: "msg" as const, at: m.createdAt, m })),
    ...extras.map((x) => ({ kind: "thread" as const, at: x.at, x })),
  ];
  return items.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
}

/** A board thread as the stream shows it: title, who and what, the poll if any. */
export function threadExtra(t: { id: string; title: string | null; body: string; displayName: string | null; pinned: boolean; poll: any; replies: number; createdAt: string }): StreamExtra {
  return {
    id: t.id,
    at: t.createdAt,
    title: t.title ?? t.poll?.question ?? "Thread",
    sub: `${t.displayName ?? "A manager"}${t.body ? `: ${t.body}` : ""}`,
    poll: t.poll ?? undefined,
    pinned: t.pinned,
    replies: t.replies,
  };
}
