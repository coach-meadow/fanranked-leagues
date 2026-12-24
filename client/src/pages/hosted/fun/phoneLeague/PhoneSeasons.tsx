/**
 * The phone's League History seasons: a row per season with its champion, the
 * runner-up and the viewer's own finish; a row opens the season. The league's own season comes first and opens the League
 * tab. The desktop's list beside the Season Viewer keeps its rows (seasonRow, liveRow).
 */
import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { ordinal } from "@shared/hosted/ordinal";
import type { HistorySeasonRow, SeasonsListResponse } from "@shared/hosted/historyParts";
import { liveSeasonText, SEASON_FINISH_NOTE, SEASON_SOURCE_LABEL } from "@shared/hosted/seasonView";
import { Avatar, FOCUS } from "../AppShell";
import { Card, CardHead } from "../DesktopShell";
import type { IntentProps } from "../prefetch";
import { teamInitials } from "../teamInitials";
import { PhoneSheet } from "./PhoneSheet";

function Row({ year, onOpen, intent, right, children }: { year: number; onOpen: () => void; intent?: IntentProps; right?: ReactNode; children: ReactNode }) {
  return (
    <button type="button" onClick={onOpen} {...intent} className={`flex w-full items-center gap-3 border-b border-border/70 py-2.5 text-left text-[13px] ${FOCUS}`} data-testid="phone-season-row">
      <span className="w-[42px] shrink-0 font-display text-[24px] leading-none tabular-nums text-secondary dark:text-foreground">{year}</span>
      <span className="min-w-0 flex-1">{children}</span>
      {right}
      <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
    </button>
  );
}

const under = (text: ReactNode) => <span className="mt-0.5 block text-[12px] leading-tight text-muted-foreground [overflow-wrap:anywhere]">{text}</span>;

export function PhoneSeasons({ data, flogo, teamIds, onLeague, onSeason, intentOf }: {
  data: SeasonsListResponse;
  flogo: (fid: string) => string | null | undefined;
  /** The league's teams today: a champion still here shows its picture. */ teamIds: readonly string[];
  onLeague: () => void;
  onSeason: (season: number) => void;
  intentOf: (season: number) => IntentProps;
}) {
  const live = data.live ? liveSeasonText(data.live.state) : null;
  // Where the imported seasons came from, behind the "i".
  const sources = [...data.seasons.reduce((m, s) => {
    if (s.source && s.source !== "here") m.set(SEASON_SOURCE_LABEL[s.source], [...(m.get(SEASON_SOURCE_LABEL[s.source]) ?? []), s.season]);
    return m;
  }, new Map<string, number[]>())];
  const champion = (s: HistorySeasonRow) => {
    const p = s.podium;
    if (!p?.championName) return <span className="font-semibold text-muted-foreground">No champion</span>;
    const id = p.championFranchiseId && teamIds.includes(p.championFranchiseId) ? p.championFranchiseId : null;
    return (
      <span className="flex min-w-0 items-center gap-2">
        {id && <Avatar text={teamInitials(p.championName)} src={flogo(id)} size={24} title={p.championName} teamId={id} />}
        <span className={`min-w-0 leading-tight [overflow-wrap:anywhere] ${id ? "font-semibold" : ""}`}>{p.championName}</span>
      </span>
    );
  };
  return (
    <PhoneSheet className="mt-3">
      <Card>
        <CardHead title="Seasons" info={<>{sources.map(([label, years]) => <span key={label}><b>{label}:</b> {years.join(", ")}</span>)}<span>{SEASON_FINISH_NOTE}</span></>} />
        {data.live && live && <Row year={data.live.season} onOpen={onLeague}><span className="font-semibold">{live.chip}</span>{under(live.note)}</Row>}
        {data.seasons.map((s) => {
          if (s.inProgress) return <Row key={s.season} year={s.season} onOpen={() => onSeason(s.season)} intent={intentOf(s.season)}><span className="font-semibold">In Progress</span>{under("Still in progress when it was imported.")}</Row>;
          const line = s.podium?.runnerUpName ? `Over ${s.podium.runnerUpName}` : null;
          return (
            <Row key={s.season} year={s.season} onOpen={() => onSeason(s.season)} intent={intentOf(s.season)}
              right={s.myFinish != null ? <span className="shrink-0 text-right"><b className="font-bold tabular-nums">{ordinal(s.myFinish)}</b>{under("You")}</span> : undefined}>
              {champion(s)}{line && under(line)}
            </Row>
          );
        })}
      </Card>
    </PhoneSheet>
  );
}
