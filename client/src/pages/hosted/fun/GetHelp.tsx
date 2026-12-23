/**
 * Get Help: a link in the commissioner's Settings and the league
 * Settings menu that opens a sheet with the support address as selectable
 * text, the league's Discord when one is connected, and the reply promise.
 * No backend: the address is the one the app already sends from and the
 * history import points commissioners to.
 */
import { useState, type ReactNode } from "react";
import { LifeBuoy } from "lucide-react";
import { SUPPORT_EMAIL } from "@/lib/sitePages";
import { Sheet } from "./Sheet";

/** The league's Discord invite, from either league payload shape. */
export function discordInviteOf(league: any): string | null {
  const d = league?.discord;
  if (d?.guild?.status && d.guild.status !== "connected") return null;
  const url = d?.guild?.inviteUrl ?? d?.guild?.url ?? d?.inviteUrl ?? null;
  return typeof url === "string" && url ? url : null;
}

/** Whether there is anywhere to send someone: a league site has no support address, only the league's Discord. */
export const hasHelp = (discordUrl: string | null | undefined): boolean => SUPPORT_EMAIL !== null || !!discordUrl;

export function GetHelpSheet({ leagueName, discordUrl, onClose }: { leagueName?: string | null; discordUrl?: string | null; onClose: () => void }) {
  const subject = encodeURIComponent(leagueName ? `Help with ${leagueName}` : "Help with my league");
  return (
    <Sheet title="Get Help" onClose={onClose}>
      <div className="space-y-4 text-[13px]">
        {SUPPORT_EMAIL && <div>
          <div className="mb-1 text-[11px] font-bold text-muted-foreground">Email</div>
          <div className="select-all break-all rounded-md border border-border bg-card px-3 py-2 font-semibold">{SUPPORT_EMAIL}</div>
          <div className="mt-1.5 text-[12px] text-muted-foreground">
            Include the league name and what you were doing. <a href={`mailto:${SUPPORT_EMAIL}?subject=${subject}`} className="font-semibold text-primary underline">Write an email</a>
          </div>
        </div>}
        {discordUrl && (
          <div>
            <div className="mb-1 text-[11px] font-bold text-muted-foreground">League Discord</div>
            <div className="text-[12px] text-muted-foreground">Your league mates may know the answer already. <a href={discordUrl} target="_blank" rel="noopener" className="font-semibold text-primary underline">Open the league Discord</a></div>
          </div>
        )}
        {SUPPORT_EMAIL && <div className="rounded-md bg-primary/5 px-3 py-2 text-[12px]">A person reads every email. We reply within one business day.</div>}
      </div>
    </Sheet>
  );
}

/** The "Get Help" link and its sheet. */
export function GetHelpLink({ leagueName, discordUrl, className = "", look }: { leagueName?: string | null; discordUrl?: string | null; className?: string; /** My Team A draws its own link (myTeamA.css `.help`) with its own mark. */ look?: { className: string; icon: ReactNode } }) {
  const [open, setOpen] = useState(false);
  if (!hasHelp(discordUrl)) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={look ? look.className : `inline-flex items-center gap-1.5 text-[13px] font-semibold text-primary hover:underline ${className}`}>
        {look ? look.icon : <LifeBuoy className="h-4 w-4" />}Get Help
      </button>
      {open && <GetHelpSheet leagueName={leagueName} discordUrl={discordUrl} onClose={() => setOpen(false)} />}
    </>
  );
}
