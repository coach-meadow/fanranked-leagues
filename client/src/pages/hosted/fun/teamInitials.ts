import { teamInitials as initials } from "@shared/hosted/teamInitials";

/** What a team's circle prints when it has no logo (shared/hosted/teamInitials.ts), "FR" for a team with no name. */
export const teamInitials = (name: string | null | undefined): string => initials(name) || "FR";
