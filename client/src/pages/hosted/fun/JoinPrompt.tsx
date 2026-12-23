/**
 * The way into a public league from its own page: a commissioner shared the league page's address, not
 * its invite link, and his friends saw the league read-only with nowhere to join. The server decides who is offered a
 * seat, by the join's own rule (server/hosted/joinLeague.ts joinPathFor), and sends the invite link as `joinPath`;
 * these only show it. Part of the league page's chunk, never the entry bundle.
 */
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { BigButton } from "./AppShell";

const joinLinkClass = "inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary px-4 py-2 text-center text-sm font-bold leading-tight text-primary-foreground";

/** The strip at the top of the league page for a signed-in reader with no team here; nothing when `path` is null. */
export function JoinPrompt({ path, desktop }: { path: string | null | undefined; desktop: boolean }) {
  if (!path) return null;
  return (
    <div data-testid="join-prompt" className="border-b border-border bg-card">
      <div className={`mx-auto flex w-full flex-wrap items-center gap-3 py-2.5 text-sm ${desktop ? "max-w-[1240px] justify-between px-6" : "max-w-md px-4"}`}>
        <span className="min-w-0 font-semibold text-foreground">You are not in this league yet.</span>
        <Link href={path} data-testid="link-join-league" className={joinLinkClass}>Join This League</Link>
      </div>
    </div>
  );
}

/** The signed-out message: Sign In, and Join This League straight to the join page when the league takes a new manager now. */
export function SignInToOpen({ joinPath, onSignIn }: { joinPath: string | null | undefined; onSignIn: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3">
      <span>{joinPath ? "Sign in to open this league, or join it." : "Sign in to open this league."}</span>
      {joinPath && <Link href={joinPath} data-testid="link-join-league" className={`${joinLinkClass} w-full`}>Join This League</Link>}
      <BigButton onClick={onSignIn} variant={joinPath ? "outline" : "primary"}>Sign In</BigButton>
    </div>
  );
}

/** The signed-out message for league `id` (a URL id: number, UUID or slug), with the join link from the public read. */
export function SignedOutJoin({ id, onSignIn }: { id: string; onSignIn: () => void }) {
  // Null for a private, full or closed league, or while it loads: the message then reads as it always has.
  const { data } = useQuery<{ joinPath: string | null }>({ queryKey: [`/api/hosted/public/leagues/${id}/join-path`], retry: false });
  return <SignInToOpen joinPath={data?.joinPath ?? null} onSignIn={onSignIn} />;
}
