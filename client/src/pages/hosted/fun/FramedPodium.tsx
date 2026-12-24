/**
 * The season podium in the League tab's navy frame: 2nd, 1st and 3rd in
 * one row over the crossed-line lattice, about half the height of the plain card's.
 */
import { Fragment, type ReactNode } from "react";
import { OnLattice } from "@/components/DiamondLattice";
import { Avatar } from "./AppShell";
import { Bar } from "./Skeletons";
import { CHAMPION_RING_COLOR } from "./reigningChampion";

export interface PodiumTeam { name: string; initials: string; logo: string | null; me: boolean; manager: string | null; record: string }
const PLACES = [
  { place: 2, size: 76, num: "text-[#9AA7BA]", ring: "ring-[#9AA7BA]" },
  { place: 1, size: 100, num: "text-[#c9a227]", ring: CHAMPION_RING_COLOR },
  { place: 3, size: 66, num: "text-[#b0682e]", ring: "ring-[#B26A3C]" },
] as const;
const GRID = "mx-auto grid max-w-[540px] grid-cols-3 justify-items-center gap-x-4 px-5 pb-5 pt-5 text-center";

/** `teams` in finishing order: the champion, the runner-up, third. */
export function FramedPodium({ teams, medal }: { teams: (PodiumTeam | null)[]; medal: ReactNode }) {
  const at = PLACES.map((p) => ({ ...p, team: teams[p.place - 1] ?? null }));
  return (
    <OnLattice>
      <div className={GRID}>
        {at.map(({ place, size, num, ring, team }) => (
          <div key={place} className="flex flex-col items-center gap-1.5 self-end">
            {team && <>
              <span className={`font-display text-[36px] leading-none ${num}`}>{place}</span>
              <span className="relative" style={{ width: size, height: size }}>
                <span className={`absolute inset-0 rounded-full ring-[3px] ${ring}`}><Avatar text={team.initials} src={team.logo} size={size} title={team.name} /></span>
                {place === 1 && medal}
              </span>
            </>}
          </div>
        ))}
        {at.map(({ place, team }) => <span key={place} className={`mt-2.5 self-center font-bold leading-tight [overflow-wrap:anywhere] ${place === 1 ? "text-[15px]" : "text-[13px]"} ${team?.me ? "text-primary" : ""}`}>{team?.name}</span>)}
        {at.some((x) => x.team?.manager || x.team?.me) && at.map(({ place, team }) => <span key={place} className="mt-0.5 text-[12px] text-muted-foreground">{[team?.manager, team?.me ? "You" : null].filter(Boolean).join(", ")}</span>)}
        {at.map(({ place, team }) => <span key={place} className="mt-0.5 whitespace-nowrap text-[13px] tabular-nums text-muted-foreground">{team?.record}</span>)}
      </div>
    </OnLattice>
  );
}

/** The same places in gray while the season's summary loads. */
export function FramedPodiumSkeleton() {
  return (
    <div role="status" aria-busy="true"><span className="sr-only">Loading the season's podium.</span><OnLattice>
      <div className={GRID}>
        {PLACES.map((p) => <div key={p.place} className="flex flex-col items-center gap-1.5 self-end"><Bar w={18} h={36} /><Bar w={p.size} h={p.size} className="rounded-full" /></div>)}
        {[0, 1].map((r) => <Fragment key={r}>{PLACES.map((p) => <span key={p.place} className="mt-2.5"><Bar w={r ? 70 : 110} h={12} /></span>)}</Fragment>)}
      </div>
    </OnLattice></div>
  );
}
