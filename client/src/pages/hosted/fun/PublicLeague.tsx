import { siteName } from "../../../../../league-site/identity";
/**
 * Public league page (dynasty build plan 7.5): what a manager shopping for a
 * league sees. Summary, standings, open teams with their best players, and
 * a way in: take over an open team, or join with the invite code when the
 * league is public. Public Leagues cards open it, so its head
 * carries the same format band and a Join League button.
 */
import { useState } from "react";
import { Link, useLocation, useParams } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Header, Footer, LeaguesMenu } from "@/lib/siteFrame";
import { SEO } from "@/lib/siteSeo";
import { SITE_NAME } from "@/lib/siteName";
import { useAuth } from "@/hooks/use-auth";
import { useSignInThen } from "@/hooks/use-sign-in-then";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { hostedFormatLabel } from "@shared/hosted/leagueType";
import { MARKET_PATH } from "@shared/hosted/marketSeo";
import { Button } from "@/components/ui/button";
import { FormatBand } from "@/components/leagues/FormatBand";
import { FORMAT_BY_KEY, leagueFormatCard } from "@/lib/leagueFormats";

import { Section, SmallButton, BigButton, EmptyState } from "./AppShell";
import { inputCls, errMsg } from "./Sheet";


type Page = {
  league: { id: string; number: string | number | null; name: string; kind: string; format?: string | null; /** The format by name, as the server names this league: Contract for a league on contracts. */ formatName?: string | null; seasonYear: number; state: string; teamCount: number; visibility: string };
  summary: string[]; blurb: string; contact: string; members: number; openSeats: number; inviteCode: string | null;
  standings: { rank: number; team: string }[]; teams: { id: string; name: string; open: boolean }[];
  orphans: { id: string; name: string; openedAt: string; note: string; rosterSize: number; pitch: string[]; payroll: number | null }[];
  constitution: string | null;
};

export default function PublicLeague() {
  const { id } = useParams<{ id: string }>();
  const [, navigate] = useLocation();
  const { user } = useAuth();
  const { toast } = useToast();
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery<Page>({ queryKey: [`/api/hosted/public/leagues/${id}`] });
  const [claiming, setClaiming] = useState<string | null>(null);
  const [teamName, setTeamName] = useState("");
  const [busy, setBusy] = useState(false);
  // Sign In to Take Over: Google or an email code, and the takeover goes ahead by itself
  // once the sign-in lands and the page has loaded, on this page or after Google's round trip. A new account skips
  // Pick Your Plan and First Steps and lands in the league.
  const afterSignIn = useSignInThen<string>(`fr-takeover-after-sign-in:${id}`, (fid) => { void claim(fid); }, !!data, true);
  const claim = async (fid: string) => {
    if (!user) { setClaiming(fid); afterSignIn.ask(fid); return; }
    setBusy(true);
    try {
      const r = await apiRequest("POST", `/api/hosted/leagues/${id}/fun/franchises/${fid}/claim`, { teamName: teamName.trim() || undefined });
      const j = await r.json();
      toast({ title: "The team is yours", description: j.name });
      qc.invalidateQueries({ queryKey: [`/api/hosted/public/leagues/${id}`] });
      navigate(`/leagues/fun/${j.leagueId}`);
    } catch (e) { toast({ title: "Could not take the team", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const l = data?.league;
  return (
    <div className="min-h-screen bg-background">
      <SEO title={l ? `${l.name} | ${siteName()}` : `League | ${siteName()}`} description={data?.blurb || (data?.summary ?? []).join(" ") || `A league hosted on ${siteName()}.`} noIndex />
      <Header />
      <LeaguesMenu />
      <main className="container mx-auto max-w-3xl px-4 py-6">
        <div className="mb-3 text-[12px] text-muted-foreground"><Link href={MARKET_PATH} className="underline">Join a League</Link> / {l?.name ?? "League"}</div>
        {isLoading ? <div className="py-6 text-[13px] text-muted-foreground">Loading.</div> : error || !data || !l ? (
          <EmptyState title="No Public Page for This League" line="It is private and not listed on the marketplace. Ask the commissioner for an invite." />
        ) : (
          <>
            {/* The page a Join a League card opens, in the same format colors as the card. */}
            <div className="overflow-hidden rounded-[12px] border border-border bg-background" data-testid="public-league-head">
              <FormatBand card={leagueFormatCard(l.format ?? l.kind, l.formatName) ?? { name: l.formatName ?? hostedFormatLabel(l.format ?? l.kind), accent: FORMAT_BY_KEY.playoff_draft.accent }} right={String(l.seasonYear)} />
              <div className="flex flex-col gap-3 p-4 md:flex-row md:items-end md:justify-between md:p-5">
                <div className="min-w-0">
                  <h1 className="break-words font-display text-[40px] leading-[.95] text-secondary dark:text-foreground md:text-[48px]">{l.name}</h1>
                  <div className="mt-1.5 text-[13px] text-muted-foreground">{data.members} of {l.teamCount} managers{l.number ? ` · League #${l.number}` : ""}</div>
                </div>
                <div className="flex shrink-0 flex-col items-start gap-1 md:items-end">
                  {data.openSeats > 0 && data.inviteCode ? (
                    <Button asChild className="h-11 px-5 font-bold"><Link href={`/leagues/join/${data.inviteCode}`} data-testid="button-join-public">Join League</Link></Button>
                  ) : null}
                  <span className="text-[13px] font-semibold tabular-nums" data-testid="text-public-seats">
                    {data.openSeats > 0 ? `${data.openSeats} open ${data.openSeats === 1 ? "seat" : "seats"}` : data.orphans.length > 0 ? `${data.orphans.length} open ${data.orphans.length === 1 ? "team" : "teams"} to take over` : "Full"}
                  </span>
                  {data.openSeats > 0 && !data.inviteCode && <span className="text-[12px] text-muted-foreground">Ask the commissioner for an invite{data.contact ? ` (${data.contact})` : ""}.</span>}
                </div>
              </div>
            </div>
            {data.blurb && <p className="mt-4 text-pretty text-[15px] leading-relaxed">{data.blurb}</p>}
            <div className="mt-4 overflow-hidden rounded-md border border-border bg-card">
              <Section label="About This League" />
              <div className="px-4 py-3 text-[13px]">{data.summary.map((s, i) => <div key={i}>{s}</div>)}{data.contact && <div className="mt-2 text-muted-foreground">Contact: {data.contact}</div>}</div>
              {data.constitution && <><Section label="From the Constitution" /><div className="whitespace-pre-wrap px-4 py-3 text-[13px] text-muted-foreground">{data.constitution}{data.constitution.length >= 600 ? "..." : ""}</div></>}
            </div>
            {/* Open teams to take over; a league with none (a room still filling) skips the section. */}
            {data.orphans.length > 0 && <div className="mt-4 overflow-hidden rounded-md border border-border bg-card">
              <Section label={`Open Teams (${data.orphans.length})`} />
              {data.orphans.map((o) => (
                <div key={o.id} className="border-b border-border px-4 py-3 last:border-b-0">
                  <div className="flex items-center justify-between gap-3">
                    <div><div className="text-[15px] font-bold">{o.name}</div><div className="text-[12px] text-muted-foreground">{o.rosterSize} players{o.payroll != null ? ` · payroll ${o.payroll}` : ""} · open since {o.openedAt.slice(0, 10)}</div></div>
                    <SmallButton onClick={() => (user ? setClaiming(claiming === o.id ? null : o.id) : void claim(o.id))} disabled={busy}>{user ? "Take Over This Team" : "Sign In to Take Over"}</SmallButton>
                  </div>
                  {o.note && <div className="mt-1 text-[13px]">{o.note}</div>}
                  {o.pitch.length > 0 && <div className="mt-1 text-[12px] text-muted-foreground">Best players: {o.pitch.join("; ")}.</div>}
                  {claiming === o.id && (
                    <div className="mt-2 flex flex-col gap-2 rounded-md border border-border bg-background p-3">
                      {user ? <>
                        <div className="text-[12px] text-muted-foreground">You take the roster, the salaries and the draft picks as they stand. Rename the team if you like.</div>
                        <input value={teamName} onChange={(e) => setTeamName(e.target.value)} placeholder={o.name} maxLength={40} className={`${inputCls} w-full`} />
                        <div><BigButton onClick={() => claim(o.id)} disabled={busy}>Confirm: Take Over {o.name}</BigButton></div>
                      </> : <div><BigButton onClick={() => claim(o.id)}>Sign In with {SITE_NAME}</BigButton></div>}
                    </div>
                  )}
                </div>
              ))}
            </div>}
            <div className="mt-4 overflow-hidden rounded-md border border-border bg-card">
              <Section label="Teams" />
              {data.standings.length > 0 ? data.standings.map((s) => <div key={s.rank} className="flex items-center gap-3 border-b border-border px-4 py-2 text-[13px] last:border-b-0"><span className="w-6 tabular-nums text-muted-foreground">{s.rank}</span><span>{s.team}</span></div>)
                : data.teams.map((t) => <div key={t.id} className="flex items-center justify-between border-b border-border px-4 py-2 text-[13px] last:border-b-0"><span>{t.name}</span>{t.open && <span className="text-[12px] font-semibold text-primary">Open</span>}</div>)}
            </div>
          </>
        )}
      </main>
      <Footer />
      {afterSignIn.dialog}
    </div>
  );
}
