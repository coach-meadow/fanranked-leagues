/**
 * The team's line over the desktop Team tab: the mark and the name, which picks another
 * team, the links under it, and the record with the place and winning percentage at the right. On another team
 * ("Viewing Bar") a navy bar over it says whose team this is, with the way back to your own, and Propose Trade ends the
 * line. The team's own color fills the line when it has one (teamColorStyle), as TeamCard does on the synced league look.
 */
import type { ReactNode } from "react";
import { Avatar, FOCUS, SmallButton } from "./AppShell";
import { Card } from "./DesktopShell";
import { teamColorStyle } from "./teamColorStyle";

/** Another team's page: back to your own, and the trade; `tradesClosed` is why no trade can be proposed now, else null. */
export interface ViewingRival { onMine: () => void; onPropose: () => void; tradesClosed: string | null }

export function TeamHeader({ teamId, initials, name, nameText, logo, color, links, big, bigSub, rival }: { teamId: string; initials: string; name: ReactNode; nameText: string; logo?: string | null; color?: string | null; links?: ReactNode; big: string; bigSub: string; rival?: ViewingRival }) {
  const tone = teamColorStyle(color);
  const muted = tone ? "text-[color:var(--tb-sub)]" : "text-muted-foreground";
  return (
    <Card style={rival ? undefined : tone ?? undefined}>
      {rival && (
        <div className="flex min-h-[46px] items-center gap-3 bg-secondary px-5 py-2 text-[13px] text-secondary-foreground">
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">Viewing <b>{nameText}</b></span>
          <button type="button" onClick={rival.onMine} className={`h-[30px] shrink-0 rounded-md bg-white px-3 text-[12px] font-semibold text-[#1C3155] hover:bg-white/90 ${FOCUS}`}>My Team</button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3 px-5 py-4" style={rival ? tone ?? undefined : undefined} data-testid="team-header">
        <Avatar text={initials} src={logo} size={56} title={nameText} teamId={teamId} onTeamColor={!!tone} />
        <div className="min-w-[220px] flex-1">
          <div className={`font-display text-[34px] leading-none ${tone ? "" : "text-secondary dark:text-foreground"}`}>{name}</div>
          {links && <div className={`mt-[7px] flex flex-wrap items-center gap-3.5 text-[13px] font-semibold ${tone ? "text-[color:var(--tb-accent)] [&_.border-border]:border-[color:var(--tb-btn-line)] [&_.text-muted-foreground]:text-[color:var(--tb-sub)]" : "text-primary"}`}>{links}</div>}
        </div>
        <div className="ml-auto text-right">
          <div className={`font-display text-[34px] leading-none tabular-nums ${tone ? "" : "text-secondary dark:text-foreground"}`}>{big}</div>
          <div className={`mt-1 text-[13px] ${muted}`}>{bigSub}</div>
        </div>
        {rival && (rival.tradesClosed ? <span className={`text-[13px] ${muted}`} title={rival.tradesClosed}>Trades Closed</span> : <SmallButton onClick={rival.onPropose} className="!h-9 !text-[13px]">Propose Trade</SmallButton>)}
      </div>
    </Card>
  );
}
