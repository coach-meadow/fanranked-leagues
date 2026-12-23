import { siteName, onNameChange } from "../../league-site/identity";
/**
 * League Visibility: the commissioner's Private / Public
 * setting on hosted_leagues.visibility. "sample" is a third stored value for
 * the read-only showcase leagues (server/hosted/sample.ts); commissioners
 * never set it and cannot change a sample league.
 *
 * Public means, everywhere at once: listed in GET /api/hosted/public, a
 * read-only public page (orphans.ts isShowable), joinable from its invite
 * page, and on the Host page's Leagues Looking for Managers tab while it has
 * an open seat (openLeagues.ts). Private leagues are reached by invite link
 * only. Pure; shared by the settings routes, the settings screens, the create
 * wizard and the rules copy.
 */
export type LeagueVisibility = "private" | "public";

export let VISIBILITY_OPTIONS: { value: LeagueVisibility; label: string; hint: string }[] = [
  { value: "private", label: "Private", hint: "Only people with the invite link can find it. They take an open team from the link while Open Join is on." },
  { value: "public", label: "Public", hint: `Listed on ${siteName()}. Anyone can find it, and take an open team while Open Join is on.` },
]; onNameChange(() => { VISIBILITY_OPTIONS = [
  { value: "private", label: "Private", hint: "Only people with the invite link can find it. They take an open team from the link while Open Join is on." },
  { value: "public", label: "Public", hint: `Listed on ${siteName()}. Anyone can find it, and take an open team while Open Join is on.` },
]; });

/** Null when the value is a visibility a commissioner may set, else the error. */
export function validateVisibility(v: unknown): string | null {
  return v === "private" || v === "public" ? null : "visibility must be private or public";
}

/**
 * The one rules line on how people join. `openJoin` is settings.membership.openJoin !== false: off, the join route
 * takes nobody from the invite link or the public list, only from a claim link (hostedFun.routes.ts join).
 */
export function visibilityLine(v: string | null | undefined, openJoin = true): string {
  if (!openJoin) return v === "public"
    ? `This is a public league: it is listed on ${siteName()}, and members join only through a claim link from the commissioner.`
    : "This is a private league: members join only through a claim link from the commissioner.";
  return v === "public"
    ? `This is a public league: it is listed on ${siteName()} and anyone can join.`
    : "This is a private league: only people with the invite link can join.";
}
