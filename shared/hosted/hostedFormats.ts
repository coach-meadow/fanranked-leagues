// On its own so the home page's format cards can list these without loading the league rules in leagueType.ts.
/** The nine hosted formats as the home page and the league cards group them: the five season-long league types, then the four October and fun formats by their kind. */
export const HOSTED_FORMATS = ["dynasty", "keeper", "redraft", "guillotine", "best_ball", "long_ball", "one_and_done", "october_box", "playoff_draft"] as const;
export type HostedFormat = (typeof HOSTED_FORMATS)[number];
