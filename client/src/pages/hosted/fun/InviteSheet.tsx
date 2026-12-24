/** Invite sheet: link, copy, native share, QR code. Same component on phone and desktop. Built on the shell's Sheet since hardening plan 2.3.
 *  The commissioner also gets each open team's claim link (on-ramp PRD, Sep 24 2026): it seats whoever opens it on that team, name and roster kept.
 *  A league with its invite link off (membership.openJoin false) fills by claim link only, so the sheet leads with those
 *  and never shows the invite link, which seats nobody there (JOIN-14). */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { trackInviteSent } from "@/lib/analytics";
import { claimLinkFor } from "@/lib/leagueInvite";
import { facebookShareUrl } from "@/lib/shareLinks";
import { SITE_NAME } from "@/lib/siteName";
import { HAS_SHARE_CARDS } from "@/lib/sitePages";
import { Copy, Share2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { BigButton, SheetActions, SmallButton } from "./AppShell";
import { FrameSheet } from "./FrameSheet";
import { Sheet, Field, Select } from "./Sheet";
import { claimShareText, inviteTeamHint, mustChooseTeam, previousManagerLine, type PreviousManager } from "@shared/hosted/join";

export type InviteTeam = { id: string; name: string; open: boolean; /** Commissioner only: the team's claim token. */ claimToken?: string | null; /** Commissioner only, an open team: its manager on the old host. */ previousManager?: PreviousManager | null };

/** A ready-to-paste group-chat message (Football Playoff Draft: Short, With Rules, Trash Talk). */
export type InviteMessage = { key: string; label: string; text: string };

export function InviteSheet({ leagueName, code, teams, messages, note, onClose, desk = false }: { /** The season league's desktop page: the link and its QR code side by side. */ desk?: boolean;  leagueName: string; code: string; teams?: InviteTeam[]; messages?: (url: string) => InviteMessage[]; note?: string | null; onClose: () => void }) {
  const { toast } = useToast();
  const open = (teams ?? []).filter((t) => t.open);
  const [team, setTeam] = useState("");
  // The invite page's own read of the league (the same query, so it is often cached): is the invite link on?
  const { data: invite } = useQuery<{ openJoin?: boolean; openTeams?: { rosterCount?: number | null }[] }>({ queryKey: [`/api/hosted/join/${code}`], staleTime: 60_000 });
  const claimOnly = invite?.openJoin === false;
  const claimable = open.filter((t) => t.claimToken);
  const claimUrl = (t: InviteTeam) => claimLinkFor(String(t.claimToken));
  // Claim links only: the picked team's claim link (the first open team's until one is picked) is the link to send.
  const picked = claimable.find((t) => t.id === team) ?? (claimOnly ? claimable[0] ?? null : null);
  const url = claimOnly ? (picked ? claimUrl(picked) : "") : `${window.location.origin}/leagues/join/${code}${team ? `?team=${team}` : ""}`;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    // The QR library loads with the sheet, not with every league page that shows a share button (speed pass, Sep 26 2026).
    let live = true;
    if (!url) return;
    import("qrcode").then(({ default: QRCode }) => {
      if (live && canvas.current) QRCode.toCanvas(canvas.current, url, { width: 220, margin: 1, color: { dark: "#132339", light: "#ffffff" } }).catch(() => {});
    }).catch(() => {});
    return () => { live = false; };
  }, [url]);
  const copy = async () => { if (!url) return; await navigator.clipboard.writeText(url); trackInviteSent(claimOnly ? "claim" : "link"); setCopied(true); toast({ title: "Invite link copied" }); setTimeout(() => setCopied(false), 1500); };
  const copyClaim = async (t: InviteTeam) => { await navigator.clipboard.writeText(claimUrl(t)); trackInviteSent("claim"); toast({ title: `Claim link for ${t.name || "that team"} copied` }); };
  // The picked team's claim link box copies the link with the words it says it is shared with (claimShareText).
  const copyClaimWithWords = async (t: InviteTeam) => { await navigator.clipboard.writeText(`${claimShareText(leagueName, t.name || "your team")}\n${claimUrl(t)}`); trackInviteSent("claim"); toast({ title: `Claim link for ${t.name || "that team"} copied` }); };
  const [allClaims, setAllClaims] = useState(claimOnly);
  useEffect(() => { if (claimOnly) setAllClaims(true); }, [claimOnly]);
  const copyMessage = async (m: InviteMessage) => { await navigator.clipboard.writeText(m.text); trackInviteSent("link"); toast({ title: `${m.label} message copied` }); };
  const share = async () => {
    if (!url) return;
    if ((navigator as any).share) { try { await (navigator as any).share({ title: leagueName, text: `Join my league on ${SITE_NAME}`, url }); return; } catch { /* dismissed */ } }
    copy();
  };
  // Facebook's share box, for a commissioner filling seats in a league-finder group. Only the open invite link goes
  // there: a claim link seats one person on one team, so it is sent to that person, never posted.
  const shareToFacebook = () => { if (!url || claimOnly) return; trackInviteSent("facebook"); window.open(facebookShareUrl(url), "_blank", "noopener,noreferrer"); };
  if (desk) {
    const link = "shrink-0 text-[12px] font-semibold text-primary hover:underline";
    const claim = picked && !claimOnly ? picked : null;
    return (
      <FrameSheet title={`Invite to ${leagueName}`} onClose={onClose} wide="xl">
        <div className={`grid ${url ? "grid-cols-[minmax(0,1fr)_290px]" : ""}`}>
          <div className="space-y-3.5 px-5 py-4 text-[13px]">
            <div className="text-[15px]">Friends join free. They just need an account.</div>
            {note && <div className="text-muted-foreground" data-testid="text-invite-note">{note}</div>}
            {claimOnly && <div data-testid="text-invite-claim-only">This league fills by claim link. Each team's link seats one person on that team.{claimable.length ? "" : " The commissioner sends each open team's claim link."}</div>}
            {(claimOnly ? claimable.length > 0 : open.length > 0) && (
              <Field label="Team for This Invite" hint={inviteTeamHint({ claimOnly, team: !!team, mustChoose: mustChooseTeam(invite?.openTeams ?? []) })}>
                <Select value={claimOnly ? picked?.id ?? "" : team} onChange={setTeam}>
                  {!claimOnly && <option value="">Any open team</option>}
                  {(claimOnly ? claimable : open).map((t) => <option key={t.id} value={t.id}>{t.name || "Unnamed team"}{t.previousManager ? `, ${previousManagerLine(t.previousManager)}` : ""}</option>)}
                </Select>
              </Field>
            )}
            {url && <div className="flex gap-2"><input readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="Invite link" className="h-9 min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 text-[13px]" /><SmallButton variant="navy" className="h-9" onClick={copy}>{copied ? "Copied" : "Copy link"}</SmallButton></div>}
            {url && <div className="flex gap-2"><SmallButton onClick={share}>Share</SmallButton>{!claimOnly && <span data-testid="invite-share-facebook"><SmallButton variant="outline" onClick={shareToFacebook}>Share to Facebook</SmallButton></span>}</div>}
            {claim && (
              <div className="border-t border-border pt-3">
                <div className="flex items-baseline justify-between gap-3"><b className="min-w-0 font-semibold [overflow-wrap:anywhere]">Claim Link for {claim.name || "This Team"}</b><button type="button" data-no-touch-target onClick={() => copyClaimWithWords(claim)} className={link}>Copy</button></div>
                <div className="mt-0.5 break-all text-[12px] text-muted-foreground">{claimUrl(claim)}</div>
                <div className="mt-1.5 text-[12px] leading-snug text-muted-foreground" data-testid="text-claim-send-to">Whoever opens it takes this team, name and roster kept. Send it to one person{claim.previousManager ? `: ${previousManagerLine(claim.previousManager)}` : ""}.</div>
                <div className="mt-1 text-[12px] leading-snug text-muted-foreground" data-testid="text-claim-words">Shared with the words: {claimShareText(leagueName, claim.name || "your team")}.</div>
              </div>
            )}
            {claimable.length > 1 && (
              <div className="border-t border-border pt-3">
                <button type="button" data-no-touch-target aria-expanded={allClaims} onClick={() => setAllClaims((v) => !v)} className={link}>{allClaims ? "Hide every team's claim link" : `Every open team's claim link (${claimable.length})`}</button>
                {allClaims && <ul className="mt-1 max-h-[260px] overflow-y-auto">{claimable.map((t) => (
                  <li key={t.id} className="flex items-baseline justify-between gap-3 border-b border-border/70 py-2 last:border-b-0"><span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{t.name || "Unnamed team"}{t.previousManager && <span className="block text-[12px] text-muted-foreground">{previousManagerLine(t.previousManager)}</span>}</span><button type="button" data-no-touch-target onClick={() => copyClaim(t)} className={link}>Copy link</button></li>
                ))}</ul>}
              </div>
            )}
            {messages && url && <ul className="border-t border-border">{messages(url).map((m) => <li key={m.key} className="border-b border-border/70 py-2 last:border-b-0"><div className="flex items-baseline justify-between gap-3"><b className="font-semibold">{m.label}</b><button type="button" data-no-touch-target onClick={() => copyMessage(m)} className={link}>Copy</button></div><div className="mt-0.5 text-[12px] text-muted-foreground">{m.text}</div></li>)}</ul>}
          </div>
          {url && <div className="flex items-center justify-center border-l border-border p-5"><span className="rounded-lg bg-white p-1.5"><canvas ref={canvas} width={220} height={220} role="img" aria-label="QR code for the invite link" /></span></div>}
        </div>
      </FrameSheet>
    );
  }
  return (
    <Sheet title={`Invite to ${leagueName}`} onClose={onClose}>
      <div className="mt-1 text-[13px] text-muted-foreground">Friends join free. They just need an account.</div>
      {note && <div className="mt-1 text-[13px] text-muted-foreground" data-testid="text-invite-note">{note}</div>}
      {claimOnly && (
        <div className="mt-2 text-[13px]" data-testid="text-invite-claim-only">
          This league fills by claim link. Each team's link seats one person on that team.{claimable.length ? "" : " The commissioner sends each open team's claim link."}
        </div>
      )}
      {(claimOnly ? claimable.length > 0 : open.length > 0) && (
        <div className="mt-3">
          <Field label="Team for This Invite" hint={inviteTeamHint({ claimOnly, team: !!team, mustChoose: mustChooseTeam(invite?.openTeams ?? []) })}>
            <Select value={claimOnly ? picked?.id ?? "" : team} onChange={setTeam}>
              {!claimOnly && <option value="">Any open team</option>}
              {(claimOnly ? claimable : open).map((t) => <option key={t.id} value={t.id}>{t.name || "Unnamed team"}{t.previousManager ? ` · ${previousManagerLine(t.previousManager)}` : ""}</option>)}
            </Select>
          </Field>
        </div>
      )}
      {url && <div className="mt-4 flex items-center justify-center rounded-lg border border-border bg-white p-3"><canvas ref={canvas} width={220} height={220} /></div>}
      {url && <div className="mt-3 flex h-11 items-center rounded-md border border-border bg-card px-3 text-[13px]"><span className="min-w-0 flex-1 truncate">{url}</span></div>}
      {picked && !claimOnly && (
        <div className="mt-3 rounded-md border border-border px-3 py-2 text-[13px]">
          <div className="flex items-center justify-between gap-2"><span className="min-w-0 font-semibold [overflow-wrap:anywhere]">Claim link for {picked.name || "this team"}</span><button type="button" onClick={() => copyClaimWithWords(picked)} className="text-[12px] font-bold text-primary">Copy</button></div>
          <div className="mt-0.5 break-all text-[12px] text-muted-foreground">{claimUrl(picked)}</div>
          <div className="mt-1 text-[11px] text-muted-foreground" data-testid="text-claim-send-to">Whoever opens it takes this team, name and roster kept. Send it to one person{picked.previousManager ? `: ${previousManagerLine(picked.previousManager)}` : ""}.</div>
          <div className="mt-1 text-[11px] text-muted-foreground" data-testid="text-claim-words">Shared with the words: {claimShareText(leagueName, picked.name || "your team")}.</div>
        </div>
      )}
      {claimable.length > 1 && (
        <div className="mt-3">
          <button type="button" onClick={() => setAllClaims((v) => !v)} className="text-[12px] font-bold text-primary">{allClaims ? "Hide Every Team's Claim Link" : `Every open team's claim link (${claimable.length})`}</button>
          {allClaims && <ul className="mt-1.5 overflow-hidden rounded-md border border-border">{claimable.map((t, i) => (
            <li key={t.id} className={`flex items-center justify-between gap-2 px-3 py-2 text-[13px] ${i > 0 ? "border-t border-border/70" : ""}`}><span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{t.name || "Unnamed team"}{t.previousManager && <span className="block text-[12px] text-muted-foreground">{previousManagerLine(t.previousManager)}</span>}</span><button type="button" onClick={() => copyClaim(t)} className="shrink-0 text-[12px] font-bold text-primary">Copy Link</button></li>
          ))}</ul>}
        </div>
      )}
      {messages && url && (
        <div className="mt-4">
          <div className="text-[13px] font-semibold">Group Chat Messages</div>
          <ul className="mt-1.5 grid gap-2">{messages(url).map((m) => (
            <li key={m.key} className="rounded-md border border-border px-3 py-2 text-[13px]">
              <div className="flex items-center justify-between gap-2"><span className="font-semibold">{m.label}</span><button type="button" onClick={() => copyMessage(m)} className="text-[12px] font-bold text-primary">Copy</button></div>
              <div className="mt-0.5 text-[12px] text-muted-foreground">{m.text}</div>
            </li>
          ))}</ul>
        </div>
      )}
      {url && (
        <SheetActions>
          <BigButton variant="outline" onClick={copy}><Copy className="h-4 w-4" />{copied ? "Copied" : "Copy link"}</BigButton>
          <BigButton onClick={share}><Share2 className="h-4 w-4" />Share</BigButton>
        </SheetActions>
      )}
      {url && !claimOnly && (
        <div className="mt-2" data-testid="invite-share-facebook">
          <BigButton variant="outline" onClick={shareToFacebook}>Share to Facebook</BigButton>
        </div>
      )}
    </Sheet>
  );
}

/** The rendered card PNG, fetched like every other API call (Bearer token, acting team); the card routes are
 *  isAuthenticated, so a cookie-only fetch got a 401 and shared the error body. Throws on a non-ok answer.
 */
export async function loadShareCard(href: string): Promise<Blob> {
  return (await apiRequest("GET", href)).blob();
}

/** The card as a blob: URL loaded with the Bearer token, revoked on unmount. A bare <img src> or link to the
 *  card route sends no token and gets a 401 (L-P1). url is null while it loads or after it fails. */
export function useShareCardUrl(href: string): { url: string | null; failed: boolean } {
  const [state, setState] = useState<{ url: string | null; failed: boolean }>({ url: null, failed: false });
  useEffect(() => {
    let live = true;
    let url: string | null = null;
    setState({ url: null, failed: false });
    loadShareCard(href).then(
      (blob) => { url = URL.createObjectURL(blob); if (live) setState({ url, failed: false }); else URL.revokeObjectURL(url); },
      () => { if (live) setState({ url: null, failed: true }); },
    );
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [href]);
  return state;
}

/** A share card's image and an "Open the card" link, both from the token-loaded blob; children sit beside the link. */
export function ShareCardPreview(props: { href: string; alt: string; children?: React.ReactNode }) {
  return HAS_SHARE_CARDS ? <LoadedCard {...props} /> : <div className="flex flex-wrap gap-1.5">{props.children}</div>;
}

function LoadedCard({ href, alt, children }: { href: string; alt: string; children?: React.ReactNode }) {
  const { url, failed } = useShareCardUrl(href);
  return (
    <>
      {url ? <img src={url} alt={alt} className="w-full rounded-md border border-border" style={{ maxWidth: 320 }} />
        : <div className="text-[12px] text-muted-foreground">{failed ? "The card did not load." : "Loading the card..."}</div>}
      <div className="mt-2 flex flex-wrap gap-1.5">{children}{url && <a className="text-[12px] underline" href={url} target="_blank" rel="noreferrer">Open the card</a>}</div>
    </>
  );
}

/** Opens a card blob in a new tab and revokes its object URL a minute later, once the tab has loaded it. */
export function openBlob(blob: Blob, revokeAfterMs = 60_000): void {
  const u = URL.createObjectURL(blob);
  window.open(u, "_blank", "noreferrer");
  setTimeout(() => URL.revokeObjectURL(u), revokeAfterMs);
}

/** Share-card button: shares the rendered PNG (native share, else clipboard, else opens the image). */
/** `shareUrl` rides along with the image where the share sheet takes a link; `onShare` runs on each tap (analytics). */
export function ShareCardButton(props: ShareCardProps) {
  return HAS_SHARE_CARDS ? <ShareButton {...props} /> : null;
}

type ShareCardProps = { leagueId: string; date?: string; className?: string; path?: string; label?: string; icon?: boolean; shareUrl?: string; onShare?: () => void };

function ShareButton({ leagueId, date, className = "", path, label, icon = false, shareUrl, onShare }: ShareCardProps) {
  const href = path ?? `/api/hosted/leagues/${leagueId}/fun/card.png${date ? `?date=${date}` : ""}`;
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  const share = async (e: React.MouseEvent) => {
    e.preventDefault();
    onShare?.();
    setBusy(true);
    let blob: Blob;
    try { blob = await loadShareCard(href); } catch (err) {
      toast({ title: "Couldn't make the card", description: errMsg(err), variant: "destructive" });
      setBusy(false);
      return;
    }
    try {
      const file = new File([blob], "fanranked-card.png", { type: "image/png" });
      const nav: any = navigator;
      if (nav.share && (!nav.canShare || nav.canShare({ files: [file] }))) { await nav.share({ files: [file], title: SITE_NAME, ...(shareUrl ? { url: shareUrl } : {}) }); return; }
      if (nav.clipboard?.write && typeof ClipboardItem !== "undefined") { await nav.clipboard.write([new ClipboardItem({ "image/png": blob })]); alert("Card copied. Paste it into a chat."); return; }
      openBlob(blob);
    } catch (err) {
      // Dismissing the share sheet is not a failure. Otherwise open the card we already have, never the bare URL (it needs the token).
      if ((err as { name?: string })?.name !== "AbortError") openBlob(blob);
    } finally { setBusy(false); }
  };
  // A button, not a link to href: opening the card route in a new tab sends no token and gets a 401 (L-P1).
  if (icon) return <button type="button" onClick={share} disabled={busy} aria-busy={busy} aria-label="Share card" title="Share card" className={`flex h-9 w-9 items-center justify-center rounded-md border border-border ${busy ? "opacity-60" : ""} ${className}`}><Share2 className="h-[18px] w-[18px]" /></button>;
  return <button type="button" onClick={share} disabled={busy} aria-busy={busy} className={`inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-xs font-semibold ${busy ? "opacity-60" : ""} ${className}`}><Share2 className="h-3.5 w-3.5" />{label ?? "Share card"}</button>;
}
