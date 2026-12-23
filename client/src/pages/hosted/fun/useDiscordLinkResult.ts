import { siteName } from "../../../../../league-site/identity";
/**
 * Back from Discord's account-link screen: /api/discord/callback lands on the
 * page that pressed Connect with ?discord=linked|denied|taken|expired|discord,
 * or on /leagues with ?discord=expired when the link could not be read at all
 *. Shows the result once and strips the param. A server-install
 * result (?discord=server|server_failed|server_denied) is DiscordPanel's to
 * announce, so it stays in the URL for that card.
 */
import { useEffect, useRef } from "react";
import { useToast } from "@/hooks/use-toast";

export const DISCORD_LINK_RESULT: Record<string, { title: string; description?: string; bad?: boolean }> = {
  linked: { title: "Discord connected", description: "You are seated in every league server you belong to, and league notices reach you as DMs." },
  denied: { title: "Discord not connected", description: "You closed the Discord screen before approving.", bad: true },
  taken: { title: "Discord not connected", description: `That Discord account is already linked to another account on ${siteName()}.`, bad: true },
  expired: { title: "Discord not connected", description: "The link took too long or was finished in a different browser. Try again from this browser.", bad: true },
  discord: { title: "Discord not connected", description: "Discord did not finish the link. Try again in a minute.", bad: true },
};

export function useDiscordLinkResult(onShown?: () => void): void {
  const { toast } = useToast();
  const shown = useRef(onShown);
  shown.current = onShown;
  useEffect(() => {
    const u = new URL(window.location.href);
    const r = u.searchParams.get("discord");
    const msg = r ? DISCORD_LINK_RESULT[r] : null;
    if (!r || !msg) return;
    u.searchParams.delete("discord");
    window.history.replaceState(null, "", u.pathname + (u.search || "") + u.hash);
    toast({ title: msg.title, description: msg.description, variant: msg.bad ? "destructive" : undefined });
    shown.current?.();
  }, [toast]);
}
