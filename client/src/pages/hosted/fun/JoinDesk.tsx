/**
 * The season league's invite page on a desktop: who is asking and every team on
 * the left, the reader's team and the one button on the right, the rules at a glance under them. It draws what
 * JoinLeague.tsx decided; who may choose, join or see what is settled there.
 */
import type { ReactNode } from "react";
import type { InviteRuleSection } from "@shared/hosted/inviteRules";
import type { InviteTeamList, InviteTeamRow } from "@shared/hosted/join";
import { Avatar, FOCUS } from "./AppShell";
import { Card, CardHead } from "./DesktopShell";
import { InviteRulesPicture } from "./InviteRulesPicture";
import { FrameBand, InfoPop, LeagueFrameProvider, MY_ROW } from "./leagueFrame";
import { teamInitials } from "./teamInitials";

const STATUS: Record<InviteTeamRow["status"], string> = { open: "Open", taken: "Taken", yours: "Yours" };

function TeamTable({ list, logoOf, onChoose }: { list: InviteTeamList; logoOf: (id: string) => string | null; onChoose: (id: string) => void }) {
  const th = "border-b border-border bg-muted/60 py-2 text-[12px] font-semibold text-muted-foreground";
  return (
    <table className="w-full text-[13px]" data-testid="join-team-list">
      <thead><tr><th className={`${th} pl-5 text-left`}><span className="inline-flex items-center gap-2">{list.title}{list.help && <InfoPop label="About the teams">{list.help}</InfoPop>}</span></th>{list.managerHeader && <th className={`${th} px-2 text-left`}>{list.managerHeader}</th>}{list.players && <th className={`${th} w-[90px] px-2 text-right`}>Players</th>}<th className={`${th} w-[90px] pr-5`}><span className="sr-only">Status</span></th></tr></thead>
      <tbody>
        {list.rows.map((r) => (
          <tr key={r.id} data-testid={`join-team-${r.id}`} className={r.chosen || r.status === "yours" ? MY_ROW : "even:bg-muted/30"}>
            <td className="border-b border-border/70 py-1.5 pl-5"><span className="flex items-center gap-2.5"><Avatar text={teamInitials(r.name)} src={logoOf(r.id)} size={28} textSize={11} /><b className="font-semibold [overflow-wrap:anywhere]">{r.name}</b></span></td>
            {list.managerHeader && <td className="border-b border-border/70 px-2 text-muted-foreground [overflow-wrap:anywhere]">{r.manager ?? ""}</td>}
            {list.players && <td className="border-b border-border/70 px-2 text-right tabular-nums">{r.players ?? ""}</td>}
            <td className="border-b border-border/70 pr-5 text-right">{r.choosable ? <button type="button" data-no-touch-target aria-pressed={r.chosen} aria-label={r.chosen ? `${r.name}, picked` : `Pick ${r.name}`} onClick={() => onChoose(r.id)} className={`text-[12px] font-semibold text-primary hover:underline ${FOCUS}`}>{r.chosen ? "Picked" : "Pick"}</button> : <span className="text-[12px] text-muted-foreground">{STATUS[r.status]}</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function JoinDesk({ inviter, league, sub, facts, prize, notice, note, list, logoOf, onChoose, seatTitle, seat, action, steps, discord, trust, rules, tiles }: {
  inviter: string;
  league: { name: string; logoUrl: string | null };
  sub: string;
  /** Dues, where the draft stands and the seats left. */
  facts: string[];
  prize: ReactNode;
  /** A draft whose start failed. */
  notice: ReactNode;
  note: { title: string; body: string; when: string } | null;
  list: InviteTeamList;
  logoOf: (id: string) => string | null;
  onChoose: (id: string) => void;
  seatTitle: string; seat: ReactNode; action: ReactNode; steps: ReactNode; discord: ReactNode; trust: ReactNode;
  rules: InviteRuleSection[] | null;
  /** The rules as tiles, for a league with no rule tables. */
  tiles: ReactNode;
}) {
  return (
    <LeagueFrameProvider value="navy">
      <Card>
        <CardHead title="You Are Invited" right={<span className="text-[12px] tabular-nums text-muted-foreground">{list.open} of {list.rows.length} teams open</span>} />
        <div className="grid md:grid-cols-[minmax(0,1fr)_340px] lg:grid-cols-[minmax(0,1fr)_420px]">
          <div className="min-w-0 border-border md:border-r">
            <div className="px-5 py-4">
              <div className="flex items-center gap-4">
                {league.logoUrl && <Avatar text={teamInitials(league.name)} src={league.logoUrl} size={72} title={league.name} />}
                <div className="min-w-0">
                  <div className="text-[14px] text-muted-foreground">{inviter} invited you to</div>
                  <h1 className="mt-1 font-display text-[46px] leading-[0.95] text-secondary dark:text-foreground [overflow-wrap:anywhere]">{league.name}</h1>
                  <div className="mt-1.5 text-[13px] text-muted-foreground">{sub}</div>
                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[13px] font-semibold">{facts.map((f) => <span key={f}>{f}</span>)}</div>
                  {prize}{notice}
                </div>
              </div>
              {note && <div className="mt-3.5 rounded-r-lg border-l-4 border-primary bg-muted/60 px-3.5 py-2.5 text-[13px]"><div className="flex items-baseline justify-between gap-3"><b className="font-semibold">{note.title}</b><span className="shrink-0 text-[12px] text-muted-foreground">{note.when}</span></div><div className="mt-0.5 [overflow-wrap:anywhere]">{note.body}</div></div>}
            </div>
            <TeamTable list={list} logoOf={logoOf} onChoose={onChoose} />
          </div>
          <div className="min-w-0">
            <FrameBand>{seatTitle}</FrameBand>
            <div className="px-5 py-3.5">{seat}{action && <div className="mt-3.5">{action}</div>}</div>
            {steps && <><FrameBand className="border-t">What Happens Next</FrameBand><div className="px-5 py-2.5">{steps}</div></>}
            {discord && <><FrameBand className="border-t">League Discord</FrameBand><div className="px-5 py-3 text-[13px]">{discord}</div></>}
            <div className="border-t border-border px-5 py-3">{trust}</div>
          </div>
        </div>
      </Card>
      {rules ? <InviteRulesPicture sections={rules} /> : <Card><CardHead title="League Rules" /><div className="p-5">{tiles}</div></Card>}
    </LeagueFrameProvider>
  );
}
