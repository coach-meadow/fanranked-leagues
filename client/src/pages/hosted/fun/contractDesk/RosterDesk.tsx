/**
 * Team Rosters in a contract league, on the desktop: every team's
 * value, surplus and cap room down the left, the picked team's roster on the right in the Rank By order.
 */
import { useState } from "react";
import { fmtAge } from "@shared/baseball/playerAge";
import { headAmount, type KeptHeadItem } from "@shared/hosted/keeperOutlook";
import { slotCode } from "@shared/hosted/rosterSlots";
import { Avatar, FOCUS } from "../AppShell";
import { FILL_SALARY, NEG, pctOf, PlayerTwo, POS, SplitBar } from "../contractLook";
import { Card, CardHead, DeskTable, type Col, type DeskRow } from "../DesktopShell";
import type { DynastyPayload, DynastyPlayer, DynastyTeam, Ranker } from "../DynastyTab";
import type { KeeperTone } from "../keeperTone";
import { evenStatWidth } from "../leagueStats";
import { teamInitials } from "../teamInitials";

/** The green and red every contract table here uses for a gain and a loss. */
const toneText = (tone: KeeperTone) => (tone === "pos" ? POS : tone === "neg" ? NEG : "text-foreground");

const SLOTS: Record<string, string> = { bench: "Bench", minors: "Minors", il: "IL", taxi: "Taxi" };
const slotOf = (p: DynastyPlayer) => (p.slot == null ? "-" : SLOTS[p.slot] ?? slotCode(p.slot));

/** A team's figures by what they are: the server names them "2027 Value", "Salary", "Surplus", "Cap Room". */
const figure = (t: DynastyTeam, end: string): KeptHeadItem | undefined => t.keptHead?.find((h) => h.label.endsWith(end));

export function RosterDesk({ d, rk }: { d: DynastyPayload; rk: Ranker }) {
  const [picked, setPicked] = useState<string | null>(null);
  const team = d.teams.find((t) => t.id === picked) ?? d.teams.find((t) => t.mine) ?? d.teams[0];
  if (!team) return null;
  const top = Math.max(1, ...d.teams.map((t) => headAmount(figure(t, "Value"))));
  const costHead = d.keepers.costHead ?? null;
  const surplus = !!costHead && !!d.keepers.desk && d.keepers.desk.kind !== "values";
  const heads = [...(costHead ? [costHead] : []), ...(surplus ? ["Surplus"] : []), rk.opt.label];
  const w = `${evenStatWidth(heads, [team.players.map((p) => rk.show(p))], { headPx: 12, pad: 24 })}px`;
  const cols: Col[] = [
    { key: "name", label: "Player" }, { key: "slot", label: "Slot" },
    ...(costHead ? [{ key: "cost", label: costHead, align: "r" as const, width: w }] : []),
    ...(surplus ? [{ key: "surplus", label: "Surplus", align: "r" as const, width: w }] : []),
    { key: "rank", label: rk.opt.label, align: "r", width: w },
  ];
  const row = (p: DynastyPlayer): DeskRow => ({ key: p.playerId, cells: {
    name: <PlayerTwo id={p.playerId} name={p.name} club={p.mlb} extra={[p.positions.join(", "), p.age != null ? `Age ${fmtAge(p.age)}` : null, p.il ? "IL" : null].filter(Boolean).join(" · ")} />,
    slot: <span className="text-muted-foreground">{slotOf(p)}</span>, cost: p.costCell ?? "-",
    surplus: <span className={`font-semibold ${toneText(p.next?.tone)}`}>{p.next?.surplusLabel ?? "-"}</span>, rank: <b className="font-semibold">{rk.show(p)}</b>,
  } });
  const main = rk.sort(team.players.filter((p) => !p.minors)), minors = rk.sort(team.players.filter((p) => p.minors));
  const band: DeskRow = { key: "minors", className: "!bg-muted/60 [&>td]:py-2", cells: { name: <b className="font-semibold text-secondary dark:text-foreground">Minors</b> } };
  const season = d.keepers.desk?.season;
  const mine = [...d.teams].sort((a, b) => Number(b.mine) - Number(a.mine));
  return (
    <Card>
      <CardHead title="Team Rosters" right={<span className="text-[12.5px] text-muted-foreground">{rk.opt.label}</span>} />
      <div className="grid grid-cols-[330px_minmax(0,1fr)]">
        <div className="border-r border-border">
          <div className="flex items-baseline justify-between border-b border-border px-5 py-2.5 text-[12.5px]"><b className="font-semibold">Team</b><span className="text-muted-foreground">{season ? `${season} Value and Surplus` : "Players"}</span></div>
          {mine.map((t) => {
            const value = figure(t, "Value"), net = figure(t, "Surplus"), room = figure(t, "Cap Room"), on = t.id === team.id;
            return (
              <button key={t.id} type="button" aria-pressed={on} onClick={() => setPicked(t.id)} className={`block w-full border-b border-border/70 px-5 py-3 text-left ${FOCUS} ${on ? "bg-primary/10 shadow-[inset_3px_0_0_hsl(var(--primary))]" : "hover:bg-muted/40"}`}>
                <span className="flex items-baseline justify-between gap-3 text-[13px]"><span className="font-semibold text-primary [overflow-wrap:anywhere]">{t.name}</span><b className="font-semibold tabular-nums">{value?.value ?? t.rosterSize}</b></span>
                {value && <SplitBar h={8} className="mt-1" parts={[{ pct: pctOf(headAmount(value), top), fill: FILL_SALARY }]} />}
                {(net || room) && <span className="mt-1 block text-[11.5px] tabular-nums text-muted-foreground">{net && <><b className={`font-semibold ${toneText(net.tone)}`}>{net.value}</b> surplus</>}{net && room && ", "}{room && <><span className={toneText(room.tone)}>{room.value}</span> cap room</>}</span>}
              </button>
            );
          })}
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 border-b border-border px-5 py-3"><Avatar text={teamInitials(team.name)} size={34} teamId={team.id} /><span className="text-[15px] font-semibold text-primary">{team.name}</span></div>
          {team.keptHead && team.keptHead.length > 0 && (
            <div className="grid border-b border-border px-5 py-2.5" style={{ gridTemplateColumns: `repeat(${team.keptHead.length},minmax(0,1fr))` }}>
              {team.keptHead.map((h) => <div key={h.label}><b className={`block text-[15px] font-semibold tabular-nums ${toneText(h.tone) || "text-secondary dark:text-foreground"}`}>{h.value}</b><span className="text-[11.5px] text-muted-foreground">{h.label}</span></div>)}
            </div>
          )}
          <DeskTable cols={cols} rows={[...main.map(row), ...(minors.length ? [band, ...minors.map(row)] : [])]} />
        </div>
      </div>
    </Card>
  );
}
