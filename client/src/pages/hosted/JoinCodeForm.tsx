/**
 * The code-or-invite-link box shared by /leagues (Join a Private League),
 * /leagues/market (Have a Code?) and the leagues landing
 * hero, for visitors too. A bare code or a pasted
 * /leagues/join or /leagues/claim link opens that page; anything else gets a
 * short line under the box.
 *
 * Managers also paste their Fantrax or Yahoo league ID or link here expecting
 * an import. An ID or link of a league they already
 * synced opens that league;
 */
import { useState, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useAuth } from "@/hooks/use-auth";
import { useLeagues } from "@/hooks/queries/leagues";
import { inviteTarget, platformOf } from "@/lib/leagueInvite";
import { HAS_LEAGUE_SYNC } from "@/lib/siteFrame";
import { SITE_NAME } from "@/lib/siteName";
import { syncMachineHref } from "@/lib/syncMachineHref";

interface SyncedId { id: string; providerLeagueId: string; provider?: string | null; sport?: string | null }

export function JoinCodeForm({ testId = "join-code", tall = false }: { testId?: string; /** 44 px controls, to line up with a page's other fields. */ tall?: boolean }) {
  const [, navigate] = useLocation();
  const { user } = useAuth();
  const { data: synced = [] } = useLeagues<SyncedId[]>({ enabled: HAS_LEAGUE_SYNC && !!user, staleTime: 60_000 });
  const [value, setValue] = useState("");
  const [error, setError] = useState<React.ReactNode | null>(null);
  // A member whose synced leagues are all football gets the football hub.
  const hubHref = syncMachineHref(synced);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = value.trim();
    // A league they already synced, by its platform ID or a link carrying it.
    const own = text && synced.find((l) => l.providerLeagueId && (text === l.providerLeagueId || (platformOf(text) && text.includes(l.providerLeagueId))));
    if (own) { setError(null); navigate(`/leagues/${own.id}`); return; }
    const platform = platformOf(text);
    if (platform) {
      setError(
        <>That is a {platform} link, not a {SITE_NAME} invite.{HAS_LEAGUE_SYNC && <> To bring that league in, <Link href={hubHref} className="underline">sync it in SyncMachine</Link>.</>}</>,
      );
      return;
    }
    const to = inviteTarget(value);
    if (!to) { setError(text ? "That is not a league code or invite link." : "Paste a code or invite link first."); return; }
    setError(null);
    navigate(to);
  };
  return (
    <form onSubmit={submit} className="w-full" data-testid={`form-${testId}`}>
      <div className="flex gap-2">
        <Input
          value={value}
          onChange={(e) => { setValue(e.target.value); if (error) setError(null); }}
          placeholder="Code or invite link"
          aria-label="League code or invite link"
          aria-invalid={!!error}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className={`${tall ? "h-11" : "h-10"} min-w-0 flex-1 bg-background`}
          data-testid={`input-${testId}`}
        />
        <Button type="submit" variant="secondary" className={`${tall ? "h-11" : "h-10"} shrink-0 px-4 font-bold`} data-testid={`button-${testId}`}>Join</Button>
      </div>
      {error && <p className="mt-1.5 text-[12px] font-semibold text-destructive" role="alert" data-testid={`error-${testId}`}>{error}</p>}
      {HAS_LEAGUE_SYNC && <p className="mt-1.5 text-[12px] text-muted-foreground">
        League on Fantrax, Yahoo or ESPN? <Link href={hubHref} className="font-semibold text-primary hover:underline" data-testid={`link-${testId}-sync`}>Sync it instead</Link>.
      </p>}
    </form>
  );
}

/** Join With Code as a button that opens the box: the Leagues page's header and the invite page's dead ends (ACQ-8). */
export function JoinCodePopover({ children, testId, align = "end" }: { children: ReactNode; testId?: string; align?: "start" | "center" | "end" }) {
  return (
    <Popover>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align={align} className="w-[min(92vw,360px)] p-3">
        <div className="mb-2 text-[13px] text-muted-foreground">Paste the code or invite link a commissioner sent you.</div>
        <JoinCodeForm testId={testId} />
      </PopoverContent>
    </Popover>
  );
}
