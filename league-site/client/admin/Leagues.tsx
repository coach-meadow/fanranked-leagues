/** Every league on the site, for its owner, and who may start one. */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { leagueStateLabel, leagueTypeLabel, type SiteHosting, type SiteLeague, type WhoStarts } from "@shared/hosted/siteLeagues";
import { ask } from "../ask";
import { siteChanged } from "../siteFacts";
import { linkClass, Problem } from "../setup/parts";
import { LEAGUES_PATH } from "./siteAdmin";

const HOSTING = "/api/admin/hosting";
const WHO: readonly [WhoStarts, string][] = [["members", "Any member"], ["invited", "Only people I invite"]];

/** The owner opens a league they do not run as its commissioner sees it. */
const hrefOf = (l: SiteLeague) => `/leagues/fun/${l.key}${l.commissioner.you ? "" : `?viewAs=commissioner&from=${encodeURIComponent(LEAGUES_PATH)}`}`;
const teamsOf = (l: SiteLeague) => `${l.teams.filled} of ${l.teams.total}`;

function List({ leagues }: { leagues: SiteLeague[] }) {
  if (!leagues.length) return <p className="border-y border-border py-4 text-muted-foreground">No leagues yet.</p>;
  const name = (l: SiteLeague) => <Link href={hrefOf(l)} className={linkClass}>{l.name}</Link>;
  return (
    <>
      <table className="hidden w-full text-left text-sm md:table">
        <thead><tr className="border-b border-border">{["League", "Commissioner", "Type", "Season", "Status", "Teams Filled"].map((h) => <th key={h} className="whitespace-nowrap py-2 pr-4 font-medium text-muted-foreground last:pr-0 last:text-right">{h}</th>)}</tr></thead>
        <tbody>{leagues.map((l) => (
          <tr key={l.id} className="border-b border-border align-top">
            <td className="py-3 pr-4">{name(l)}</td>
            <td className="py-3 pr-4">{l.commissioner.name}<div className="break-all text-muted-foreground">{l.commissioner.email}</div></td>
            <td className="py-3 pr-4">{leagueTypeLabel(l.type)}</td>
            <td className="py-3 pr-4 tabular-nums">{l.season}</td>
            <td className="whitespace-nowrap py-3 pr-4">{leagueStateLabel(l.state)}</td>
            <td className="py-3 text-right tabular-nums">{teamsOf(l)}</td>
          </tr>
        ))}</tbody>
      </table>
      <ul className="divide-y divide-border border-y border-border text-sm md:hidden">{leagues.map((l) => (
        <li key={l.id} className="py-3">
          <div className="flex justify-between gap-3"><span>{name(l)}</span><span className="shrink-0">{leagueStateLabel(l.state)}</span></div>
          <div className="mt-1 flex justify-between gap-3 text-muted-foreground"><span className="min-w-0 break-words">{l.commissioner.name}</span><span className="shrink-0">{leagueTypeLabel(l.type)}, {l.season}</span></div>
          <div className="text-muted-foreground">{teamsOf(l)} teams filled</div>
        </li>
      ))}</ul>
    </>
  );
}

function Hosting({ hosting }: { hosting: SiteHosting }) {
  const cache = useQueryClient();
  const [copied, setCopied] = useState(false);
  const change = useMutation({
    mutationFn: ({ method, path = "", body }: { method: "PUT" | "POST" | "DELETE"; path?: string; body?: unknown }) => ask<SiteHosting>(method, HOSTING + path, body),
    onSuccess: (now) => { setCopied(false); siteChanged({ anyoneStarts: now.whoStarts === "members" }); cache.setQueryData([HOSTING], now); },
  });
  const { link, hosts, whoStarts } = hosting, busy = change.isPending;
  return (
    <>
      <div className="grid gap-x-11 gap-y-9 md:grid-cols-2">
        <section>
          <h2 className="mb-3 font-display text-2xl">Invite Someone to Run a League</h2>
          {link ? <>
            <div className="flex gap-2">
              <Input readOnly value={link} aria-label="Invite link" onFocus={(e) => e.target.select()} />
              <Button onClick={() => void navigator.clipboard.writeText(link).then(() => setCopied(true), () => {})}>{copied ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}{copied ? "Copied" : "Copy"}</Button>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">Anyone with this link can make an account and start leagues.</p>
            <div className="mt-3 flex gap-5 text-sm">
              <button type="button" className={linkClass} disabled={busy} onClick={() => change.mutate({ method: "POST", path: "/link" })}>Make a new link</button>
              <button type="button" className={linkClass} disabled={busy} onClick={() => change.mutate({ method: "DELETE", path: "/link" })}>Turn off</button>
            </div>
          </> : <Button disabled={busy} onClick={() => change.mutate({ method: "POST", path: "/link" })}>Make an invite link</Button>}
        </section>
        <section>
          <h2 className="mb-3 font-display text-2xl" id="who-starts">Who Can Start a League</h2>
          <div role="radiogroup" aria-labelledby="who-starts" className="space-y-3">{WHO.map(([who, label]) => (
            <label key={who} className="flex cursor-pointer items-center gap-3">
              <input type="radio" name="who-starts" className="h-5 w-5 accent-primary" checked={whoStarts === who} disabled={busy} onChange={() => change.mutate({ method: "PUT", body: { whoStarts: who } })} />{label}
            </label>
          ))}</div>
        </section>
      </div>
      {change.isError && <Problem>{change.error.message}</Problem>}
      {hosts.length > 0 && (
        <section className="mt-9">
          <h2 className="mb-3 font-display text-2xl">Invited to Start Leagues</h2>
          <ul className="divide-y divide-border border-y border-border text-sm">{hosts.map((p) => (
            <li key={p.id} className="flex items-start justify-between gap-4 py-3">
              <div className="min-w-0"><span className="font-medium">{p.name}</span><div className="break-all text-muted-foreground">{p.email}</div></div>
              <button type="button" className={linkClass} disabled={busy} aria-label={`Remove ${p.name}`} onClick={() => change.mutate({ method: "DELETE", path: `/people/${encodeURIComponent(p.id)}` })}>Remove</button>
            </li>
          ))}</ul>
        </section>
      )}
    </>
  );
}

export function Leagues() {
  const leagues = useQuery({ queryKey: ["/api/admin/site-leagues"], queryFn: () => ask<SiteLeague[]>("GET", "/api/admin/site-leagues") });
  const hosting = useQuery({ queryKey: [HOSTING], queryFn: () => ask<SiteHosting>("GET", HOSTING) });
  const failed = leagues.error ?? hosting.error;
  if (failed) return <Problem>{failed.message}</Problem>;
  if (!leagues.data || !hosting.data) return <Skeleton className="h-96 w-full" />;
  return <div className="space-y-10"><List leagues={leagues.data} /><Hosting hosting={hosting.data} /></div>;
}
