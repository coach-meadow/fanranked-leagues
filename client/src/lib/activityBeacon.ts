import { apiPath } from "@/lib/discordActivity";
import { getAuthHeaders } from "./queryClient";
import { getViewAs } from "./adminViewAs";
import type { MockDraftEvent } from "@shared/activityEvents";
import { draftSport, type DraftConfig } from "@shared/mockDraft/types";

/** One draft from its first pick on (picks aren't known yet): the "started"
 *  activity event's dedupe key. A "Run it back" re-run shares its parent's
 *  seed, so its lineage keeps it a separate start. */
export function draftStartKey(config: Pick<DraftConfig, "sport" | "mode" | "seed" | "lineage">): string {
  const rerun = config.lineage ? `-${config.lineage.parentDraftId}-${config.lineage.variant.label}` : "";
  return `${draftSport(config)}-${config.mode}-${config.seed}${rerun}`;
}

/**
 * Mock draft room events (started / finished) for the admin Mock Drafts card.
 * `draftKey` names one draft; each event is sent once per draft per browser,
 * so a resumed or re-rendered room never counts twice. Same rules as the
 * page beacon: signed-in members only, never view-as, never blocks.
 */
export async function reportMockDraftEvent(event: MockDraftEvent, draftKey: string): Promise<void> {
  try {
    if (getViewAs()) return;
    const sentKey = `fr-mdm-${event}-${draftKey}`;
    try {
      if (localStorage.getItem(sentKey)) return;
    } catch { /* storage blocked: send anyway */ }
    const headers = await getAuthHeaders();
    if (!headers.Authorization) return;
    try {
      localStorage.setItem(sentKey, "1");
    } catch { /* ignore */ }
    void fetch(apiPath("/api/activity/mock"), {
      method: "POST",
      keepalive: true,
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ event }),
    }).catch(() => {});
  } catch {
    // telemetry must never break the room
  }
}
