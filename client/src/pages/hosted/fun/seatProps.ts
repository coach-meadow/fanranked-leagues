/** What the seats panels take off the league page's meta; its own file so a page can read it without loading the panels. */
import { leagueTeamRange } from "@shared/hosted/guillotine";

/** The league's seats and who runs them, as MembersPanel and MembersTable take them, off the league page's meta. */
export const seatProps = (meta: any) => ({
  leagueId: meta.league.id as string, kind: meta.league.kind as string, franchises: meta.franchises, commissionerUserId: meta.commissionerUserId as string | undefined,
  coCommissioners: (meta.coCommissioners ?? []) as string[], teamlessCo: meta.teamlessCoCommissioners, isOwner: !!meta.isOwner,
});

/** The same for a full-season league, whose commissioner also runs its team count, member emails and keeper reminders. */
export const seasonSeatProps = (meta: any) => ({
  ...seatProps(meta), kind: "dynasty", leagueName: meta.league.name as string, state: meta.league.state, teamCount: meta.franchises.length as number,
  teamRange: leagueTeamRange({ ...meta.league, teamCount: meta.franchises.length }), userId: meta.userId ?? null, multiTeam: !!meta.multiTeam,
  keeperStatus: meta.keeperStatus ?? null, emailOff: meta.membership?.emailOff === true,
});
