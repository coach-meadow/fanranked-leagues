/**
 * "Copy a League I Run" on the start-a-league page:
 * a commissioner starting a second league with the same rules picks one they
 * already run. A full-season league opens in the setup wizard with every answer
 * filled in from it, and the wizard's Create makes it
 * (setup/fromLeague.ts). A fun format (Playoff Draft, Long Ball) has no wizard, so it
 * is still copied at once by the clone the Settings tab offers.
 */
import { useState } from "react";
import { trackLeagueCreated } from "@/lib/analytics";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { LEAGUE_NAME_MAX, NAME_MIN } from "@shared/hosted/names";
import { defaultSeasonYear, seasonYearChoices, seasonYearLabel } from "@shared/hosted/calendar";
import { etToday } from "@shared/hosted/etTime";
import { HOSTED_KINDS } from "@shared/hosted/hosting";
import { hostedFormatLabel } from "@shared/hosted/leagueType";
import { Card, DeskButton } from "./DesktopShell";
import { BigButton } from "./AppShell";
import { DoorSignIn } from "./DoorSignIn";
import { Toggle, inputCls } from "./Sheet";
import { wizardFromLeague, type CopySource } from "./setup/fromLeague";
import type { WizardState } from "./setup/wizardState";

interface HomeCard { id: string; name: string; kind: string; leagueType: string; format?: string | null; formatName?: string | null; teamCount: number; seasonYear: number; state: string; isCommissioner: boolean; sandbox: boolean }

/** A baseball hosted kind the clone copies (the football Playoff Draft has its own create flow). */
const isHostedKind = (k: string) => (HOSTED_KINDS as readonly string[]).includes(k);

/** `onOpenSetup` opens the setup wizard on a full-season league's answers (FunCreate keeps them and switches to the wizard). */
export function CopyLeagueCreate({ desktop = false, onOpenSetup }: { desktop?: boolean; onOpenSetup: (s: WizardState) => void }) {
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const q = useQuery<{ cards: HomeCard[] }>({ queryKey: ["/api/hosted/leagues/home"], enabled: !!user });
  // One card per team for a manager with several teams in a league: list each league once. Every baseball
  // format the commissioner runs, not only full-season ones: the clone (renewClone.ts cloneLeague)
  // copies any kind, so a Playoff Draft or Long Ball commissioner copies here too.
  const mine = (q.data?.cards ?? []).filter((c, i, all) => c.isCommissioner && !c.sandbox && isHostedKind(c.kind) && all.findIndex((x) => x.id === c.id) === i);
  const [picked, setPicked] = useState("");
  const [name, setName] = useState("");
  const [withTeams, setWithTeams] = useState(true);
  // The season under way, in Eastern time, from the offered years the wizard and the clone route use (W016).
  const today = etToday();
  const [year, setYear] = useState(() => String(defaultSeasonYear(today)));
  const [busy, setBusy] = useState(false);
  const source = mine.find((c) => c.id === picked) ?? null;
  const pick = (id: string) => { setPicked(id); const c = mine.find((x) => x.id === id); if (c) setName(`${c.name} (${year})`); };
  // A full-season league opens in the setup wizard; the wizard's Basics step holds its name and season too.
  const inSetup = source?.kind === "dynasty";
  const openSetup = async () => {
    if (!source) return;
    setBusy(true);
    try {
      const r = await apiRequest("GET", `/api/hosted/leagues/${source.id}/fun/copy-source`);
      const src = (await r.json()) as CopySource;
      onOpenSetup(wizardFromLeague(src, { name: name.trim(), seasonYear: Number(year), withTeams }));
      toast({ title: `Every setting from ${source.name} is filled in`, description: "Change anything you want on any step, then create the league." });
    } catch (e) { toast({ title: "Could not read the league", description: errMsg(e), variant: "destructive" }); setBusy(false); }
  };
  const copy = async () => {
    if (!source) return;
    if (inSetup) return openSetup();
    setBusy(true);
    try {
      const r = await apiRequest("POST", `/api/hosted/leagues/${source.id}/fun/clone`, { name: name.trim() || null, withTeams, withManagers: false, seasonYear: Number(year) });
      const j = await r.json();
      toast({ title: `${j.name} is set up`, description: `${j.teams} ${j.teams === 1 ? "team" : "teams"}, every rule from ${source.name}. Send the invite link; the setup checklist tracks the rest.` });
      trackLeagueCreated({ leagueId: String(j.id), source: "copy" });
      navigate(`/leagues/fun/${j.id}?tab=league`);
    } catch (e) { toast({ title: "Could not copy the league", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  const Btn = desktop ? DeskButton : BigButton;
  const copyText = "Pick a league you run. The setup opens with its scoring, roster spots, waivers, trades, draft, playoffs, keepers and calendar filled in, so you change only what you want before you create it. Rosters start empty.";
  const body = !user ? (
    <DoorSignIn line="Sign in to see the leagues you run." desktop={desktop} />
  ) : q.isLoading ? <div className="text-[13px] text-muted-foreground">Reading your leagues.</div>
  : mine.length === 0 ? <div className="text-[13px] text-muted-foreground">You do not run a league yet. Start one with the first door and copy it here next time.</div>
  : (
    <div className="flex flex-col gap-3">
      <label className="block text-[12px]"><span className="mb-1 block font-semibold">League to Copy</span>
        <select value={picked} onChange={(e) => pick(e.target.value)} className={inputCls}>
          <option value="">Pick a league</option>
          {mine.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.seasonYear}, {c.teamCount} teams, {c.formatName ?? hostedFormatLabel(c.format ?? c.kind)})</option>)}
        </select>
      </label>
      {source && (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-[12px]"><span className="mb-1 block font-semibold">New League Name</span><input value={name} maxLength={LEAGUE_NAME_MAX} onChange={(e) => setName(e.target.value)} className={inputCls} /></label>
            <label className="block text-[12px]"><span className="mb-1 block font-semibold">Season Year</span><select value={year} onChange={(e) => setYear(e.target.value)} className={inputCls}>{seasonYearChoices(today).map((y) => <option key={y} value={String(y)}>{seasonYearLabel(y, today)}</option>)}</select></label>
          </div>
          <Toggle label="Keep the same teams" hint="The team names come over as open seats, so the same managers can claim them. Off starts with your seat, plus open seats for the rest of the teams in a draft league." checked={withTeams} onChange={setWithTeams} />
          <div className={desktop ? "" : "w-full"}><Btn onClick={copy} disabled={busy || name.trim().length < NAME_MIN}>{inSetup ? (busy ? "Opening" : "Open the Setup") : busy ? "Copying" : `Copy ${source.name}`}</Btn></div>
        </>
      )}
    </div>
  );
  if (desktop) {
    return (
      <Card>
        <div className="px-8 pb-7 pt-6">
          <div className="font-display text-[26px] leading-none">Copy a League I Run</div>
          <div className="mt-1.5 text-sm text-muted-foreground">{copyText}</div>
          <div className="mt-4">{body}</div>
        </div>
      </Card>
    );
  }
  return (
    <div className="border-b border-border/70 px-4 pb-3 pt-3.5">
      <div className="font-display text-[22px] leading-none">Copy a League I Run</div>
      <div className="mt-1 text-xs leading-snug text-muted-foreground">{copyText}</div>
      <div className="mt-3">{body}</div>
    </div>
  );
}
