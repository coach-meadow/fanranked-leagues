/**
 * The league's player card door (hardening plan 4.1): any player's name inside a league opens his card as this league
 * sees him (PlayerProfile.tsx, or the hosted phone's own card). This file holds the provider and the name.
 */
import { usePlayerOverrideNote } from "./leagueScoring";
import { createContext, lazy, Suspense, useContext, useMemo, useState, type ComponentType, type ReactNode } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { trackPlayerTouch } from "@/lib/analytics";
import { HAS_PLAYER_PAGES } from "@/lib/sitePages";
import { PickHimButtons, pickSides } from "./PickHimButtons";
// The profile loads on the first tap, not with the league page (speed pass, Sep 26 2026); the league shells warm it when idle.
export const preloadPlayerProfile = () => import("./PlayerProfile");
const PlayerProfile = lazy(() => preloadPlayerProfile().then((m) => ({ default: m.PlayerProfile })));
/** The desktop hosted league's card, loaded the same way. */
const preloadDeskCard = () => import("./deskCard/DeskCard");
const DeskCard = lazy(() => preloadDeskCard().then((m) => ({ default: m.DeskCard })));
import { intentProps, playerProfileKey } from "./prefetch";
import { useHostedLook } from "../phone/hostedLookContext";
import type { HostedPlayerCardProps } from "../phone/screens/player/PlayerCardScreen";

export type CardPlayer = { id: string; name: string; team?: string | null; /** Where a player no MLB club holds plays, as the server sends it; shown in place of his team. */ club?: string | null; positions?: string[] };
export type CardActions = {
  add?: (p: CardPlayer) => void;
  trade?: (p: CardPlayer, ownerFranchiseId: string) => void;
  /** Trades are closed for this manager (TRADE-11): why, shown where Trade For would be. */
  tradeClosed?: string;
  /** One and Done (playoff readiness A2): pick him for a slot today, or set him as the alternate. */
  pick?: (p: CardPlayer, slot: "H" | "P", asAlternate: boolean) => void;
  /** One and Done direction A: pick him for a later day he plays, and the saved list. */
  pickFor?: (p: CardPlayer, date: string, slot: "H" | "P") => void;
  save?: (p: CardPlayer, saved: boolean) => void;
  isSaved?: (playerId: string) => boolean;
};
type Ctx = { leagueId: string; myFranchiseId: string | null; open: (id: string, name?: string) => void; /** Starts loading the card this page opens. */ warm: () => void };
const CardCtx = createContext<Ctx | null>(null);

/** `desk`: the desktop league page's own card (deskCard/). Every other page opens the card it always has. */
export function PlayerCardProvider({ leagueId, myFranchiseId, actions, desk = false, children }: { leagueId: string; myFranchiseId: string | null; actions?: CardActions; desk?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState<{ id: string; name?: string } | null>(null);
  const value = useMemo<Ctx>(
    () => ({
      leagueId,
      myFranchiseId,
      open: (id, name) => {
        trackPlayerTouch({ id, name }, "league_card");
        setOpen({ id, name });
      },
      warm: () => { void (desk ? preloadDeskCard() : preloadPlayerProfile()); },
    }),
    [leagueId, myFranchiseId, desk],
  );
  // Hosted Leagues on Phones: inside the hosted phone shell only, the spec's card (registered by slice H1)
  // takes today's props; everywhere else, today's profile. Reading the look loads no phone code.
  const HostedCard = useHostedLook()?.screens.player as unknown as ComponentType<HostedPlayerCardProps> | undefined;
  return (
    <CardCtx.Provider value={value}>
      {children}
      {/* The profile (PlayerProfile.tsx) replaces the card sheet; the provider and PlayerName stay. */}
      {open && <Suspense fallback={null}>{HostedCard
        ? <HostedCard leagueId={leagueId} myFranchiseId={myFranchiseId} playerId={open.id} name={open.name} actions={actions} onClose={() => setOpen(null)} />
        : desk ? <DeskCard leagueId={leagueId} myFranchiseId={myFranchiseId} playerId={open.id} name={open.name} actions={actions} onClose={() => setOpen(null)} />
        : <PlayerProfile leagueId={leagueId} myFranchiseId={myFranchiseId} playerId={open.id} name={open.name} actions={actions} onClose={() => setOpen(null)} />}</Suspense>}
    </CardCtx.Provider>
  );
}

/** Open a player's card from anywhere under the provider. Null when no card is mounted. */
export function usePlayerCard(): ((id: string, name?: string) => void) | null {
  const ctx = useContext(CardCtx);
  return ctx ? ctx.open : null;
}

/** A player's name that opens his card inside a league; a plain link to the public page when no card is mounted.
 *  Never truncated (AGENTS.md): a table cell keeps it on one line with whitespace-nowrap, elsewhere it wraps (L-P9). */
/** `noTouchTarget` opts the name out of the phone-wide 44px button minimum
 *  (index.css) where the row around it already gives the tap room: the
 *  minimum turned the name into a tall box with a gap under it.
 */
export function PlayerName({ id, name, className = "", noTouchTarget }: { id: string; name: string; className?: string; noTouchTarget?: boolean }) {
  const ctx = useContext(CardCtx);
  const qc = useQueryClient();
  // A commissioner's override shows beside the name in every league view, so nobody takes it for real eligibility.
  const overrideNote = usePlayerOverrideNote(id);
  const mark = overrideNote ? <OverrideMark note={overrideNote} /> : null;
  if (!ctx) return <>{HAS_PLAYER_PAGES ? <Link href={`/player/${id}`} className={className}>{name}</Link> : <span className={className}>{name}</span>}{mark}</>;
  // Speed pass: the profile starts loading on hover, press or focus, so it opens on its data.
  const intent = intentProps(qc, playerProfileKey(ctx.leagueId, id));
  const { warm } = ctx;
  return <><button type="button" onPointerEnter={() => { warm(); intent.onPointerEnter(); }} onPointerDown={() => { warm(); intent.onPointerDown(); }} onFocus={() => { warm(); intent.onFocus(); }} data-no-touch-target={noTouchTarget ? "" : undefined} className={`inline-block max-w-full align-bottom text-left ${className}`} onClick={(e) => { e.stopPropagation(); ctx.open(id, name); }}>{name}</button>{mark}</>;
}

/** The commissioner's override word for a player, or nothing: what PlayerName draws after the name, for a row that draws
 *  its own name (the hosted phone's HostedPlayerRow and Players rows). */
export function PlayerOverrideMark({ id }: { id: string }) {
  const note = usePlayerOverrideNote(id);
  return note ? <OverrideMark note={note} /> : null;
}

/** The word beside a player a commissioner changed. The note says what changed and why. */
function OverrideMark({ note }: { note: string }) {
  return <span title={note} data-testid="text-player-override" className="ml-1 whitespace-nowrap text-[10px] font-bold text-muted-foreground">Override</span>;
}
