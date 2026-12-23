/** Whether an invite still opens a place in a league, or lets someone start one. Each kind of link is checked by the code that honours it. */
import { eq } from "drizzle-orm";
import { hostedFranchises } from "../../../shared/models/hostedLeagues";
import { inviteOf } from "../../../shared/hosted/siteInvites";
import { DraftEngineError } from "../../../server/hosted/core/errors";
import type { HostedDb } from "../../../server/hosted/core/db";
import { coManagerInvitePreview } from "../../../server/hosted/coManagers";
import { claimTarget, inviteRefusal, leagueForInvite } from "../../../server/hosted/joinLeague";
import { handoffTarget } from "../../../server/hosted/leagueHandoff";
import { startLinkStands } from "../hosts/hosts";

/** `path`: the invite's page, as the visitor opened it. */
export async function inviteStands(db: HostedDb, path: unknown): Promise<boolean> {
  const invite = inviteOf(path);
  if (!invite) return false;
  switch (invite.kind) {
    case "start": return startLinkStands(invite.token);
    case "join": {
      const league = await leagueForInvite(db, invite.token);
      if (!league) return false;
      // The join's own answer: a full, closed or drafting league seats nobody new.
      const teams = await db.select({ userId: hostedFranchises.userId }).from(hostedFranchises).where(eq(hostedFranchises.leagueId, league.id));
      return (await inviteRefusal(db, league, teams)) === null;
    }
    // A team that has its manager has no place left for a new person.
    case "claim": return (await claimTarget(db, invite.token))?.franchise.userId === null;
    case "handoff": return (await handoffTarget(db, invite.token)) !== null;
    case "co-manage":
      // Asked as someone with no account: the link is on and the team has room.
      try { return (await coManagerInvitePreview(db, invite.token, "")).refusal === null; }
      catch (e) { if (e instanceof DraftEngineError) return false; throw e; }
  }
}
