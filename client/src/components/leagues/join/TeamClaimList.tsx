/**
 * "Which team is yours?" for a shared league. Lists the synced league's teams from the invite
 * preview; teams somebody already holds are disabled and labeled. A last row,
 * "That's not my team, ask the commissioner", picks NO team (null) so the
 * person can still join and claim later, or have the commissioner assign one.
 *
 * Controlled: `value` is undefined until the person picks, a teamId for a
 * team, or null for "no team". Rendered inline in the join card; the same
 * list can back a claim step elsewhere (members without a team).
 */
import { Check, Crown, UserX } from "lucide-react";
import { cn } from "@/lib/utils";

export interface ClaimableTeam {
  teamId: string;
  teamName: string;
  claimed: boolean;
}

/** undefined = nothing chosen yet; null = "not my team" (join without a team). */
export type TeamChoice = string | null | undefined;

const rowBase =
  "flex w-full items-center gap-3 rounded-md border px-3 py-2.5 text-left text-sm transition-colors " +
  "focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function TeamClaimList({
  teams,
  value,
  onChange,
  disabled = false,
}: {
  teams: readonly ClaimableTeam[];
  value: TeamChoice;
  onChange: (next: string | null) => void;
  disabled?: boolean;
}) {
  const noTeam = value === null;
  return (
    <div className="space-y-2" role="radiogroup" aria-label="Which team is yours?" data-testid="team-claim-list">
      <div className="grid max-h-72 gap-1.5 overflow-y-auto pr-0.5">
        {teams.map((t) => {
          const selected = value === t.teamId;
          return (
            <button
              key={t.teamId}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled || t.claimed}
              onClick={() => onChange(t.teamId)}
              data-testid={`button-claim-team-${t.teamId}`}
              className={cn(
                rowBase,
                t.claimed
                  ? "cursor-not-allowed border-border/60 bg-muted/40 text-muted-foreground"
                  : selected
                    ? "border-primary bg-primary/10 font-medium"
                    : "border-border bg-card hover:bg-muted/60",
              )}
            >
              {selected ? (
                <Check className="h-4 w-4 shrink-0 text-primary" />
              ) : (
                <Crown className={cn("h-4 w-4 shrink-0", t.claimed ? "text-muted-foreground/60" : "text-muted-foreground")} />
              )}
              <span className="min-w-0 flex-1 truncate">{t.teamName}</span>
              {t.claimed && (
                <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium uppercase tracking-wide">
                  claimed
                </span>
              )}
            </button>
          );
        })}
      </div>
      <button
        type="button"
        role="radio"
        aria-checked={noTeam}
        disabled={disabled}
        onClick={() => onChange(null)}
        data-testid="button-claim-team-none"
        className={cn(
          rowBase,
          noTeam ? "border-primary bg-primary/10 font-medium" : "border-dashed border-border text-muted-foreground hover:bg-muted/60 hover:text-foreground",
        )}
      >
        {noTeam ? <Check className="h-4 w-4 shrink-0 text-primary" /> : <UserX className="h-4 w-4 shrink-0" />}
        <span className="min-w-0 flex-1">That's Not My Team, Ask the Commissioner</span>
      </button>
      <p className="text-xs text-muted-foreground">
        You can join without a team. Your commissioner can assign one later, or you can claim one from the league page.
      </p>
    </div>
  );
}
