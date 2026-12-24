/**
 * The Trade Block page on desktop. By Team is the default: each team's panel
 * says what it wants, with its players beside it, hitters and pitchers under their own heads. All Players is one table to
 * sort. Every league category is a column of its own; nothing is typed under a name. My Matches stays on the League tab.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { isPitcherOnlyPos } from "@shared/hosted/rosterSlots";
import { Avatar, Loading, LoadError, SmallButton } from "./AppShell";
import { Segmented } from "./leagueFrame";
import { MyBlockDialog } from "./lazyParts";
import type { PanelCtx } from "./TradesPanel";
import { teamInitials } from "./TradeDeal";
import { deskCats, sortPlayers, StatTable, useNameWidth, useStatWidth, type DeskCol, type DeskPlayer, type TableSort } from "./tradeDesk";
import { money, rankText } from "./tradeRows";

type BlockPlayer = DeskPlayer & { fid: string };
const isPitcher = (p: any): boolean => p?.pitcher ?? isPitcherOnlyPos(p?.positions ?? []);

/** Every other team's block, the team with the best player this season first, each team's players best first. */
export function blockTeams(data: any, me: string | null): { fid: string; wants: string; note: string; players: BlockPlayer[] }[] {
  const byId: Record<string, any> = data?.playersById ?? {};
  const val = (p?: DeskPlayer) => Number(p?.dollars ?? -1e9);
  return Object.entries((data?.blocks ?? {}) as Record<string, any>)
    .filter(([fid, b]) => fid !== me && (b.players ?? []).length > 0)
    .map(([fid, b]) => ({ fid, wants: String(b.wants ?? ""), note: String(b.note ?? ""), players: (b.players as string[]).map((id): BlockPlayer => ({ ...byId[id], playerId: id, name: byId[id]?.name ?? id, pitcher: isPitcher(byId[id]), fid })).sort((x, y) => val(y) - val(x) || Number(x.rank ?? 1e9) - Number(y.rank ?? 1e9)) }))
    .sort((a, b) => val(b.players[0]) - val(a.players[0]));
}

export function TradeBlockDesk({ ctx, team, onTeam, onPropose }: { ctx: PanelCtx; /** One team's block, or "all". */ team: string; onTeam?: (id: string) => void; /** Opens the trade table with that team, asking for that player when one is named. Left out for a viewer with no team. */ onPropose?: (partner: string, get?: string) => void }) {
  const key = `/api/hosted/leagues/${ctx.leagueId}/trade-block`;
  const { data, isLoading, error, refetch } = useQuery<any>({ queryKey: [key] });
  const [view, setView] = useState<"team" | "all">("team");
  const [kind, setKind] = useState<"H" | "P">("H");
  const [sort, setSort] = useState<TableSort>({ key: "dollars", dir: "desc" });
  const [editing, setEditing] = useState(false);
  const me = ctx.myFranchiseId;
  const fname = (id: string) => ctx.franchises.find((f) => f.id === id)?.name ?? "A team";
  const teams = blockTeams(data, me).filter((t) => team === "all" || t.fid === team);
  const everyone = teams.flatMap((t) => t.players);
  const cats = deskCats(data?.hitCats, data?.pitCats);
  const statW = useStatWidth(everyone, cats, { pad: 14, min: 48 });
  const nameW = useNameWidth(everyone);
  const mine = me ? data?.blocks?.[me] : null;
  const myNames = ((mine?.players ?? []) as string[]).map((id) => data?.playersById?.[id]?.name ?? id);
  const leads: DeskCol<BlockPlayer>[] = [
    { key: "rank", label: "Rank", w: 52, className: "text-muted-foreground", cell: (p) => rankText(p.rank), sort: (p) => p.rank ?? null, asc: true },
    { key: "dollars", label: data?.season ? `${data.season} $` : "$", w: 72, className: "font-semibold", cell: (p) => money(p.dollars), sort: (p) => p.dollars ?? null },
  ];
  const offer: DeskCol<BlockPlayer>[] = onPropose ? [{ key: "offer", label: "", w: 76, cell: (p) => <SmallButton variant="outline" onClick={() => onPropose(p.fid, p.playerId)}>Offer</SmallButton> }] : [];
  const teamName = (id: string, cls = "") => (onTeam ? <button type="button" data-no-touch-target onClick={() => onTeam(id)} className={`text-left font-semibold text-primary hover:underline ${cls}`}>{fname(id)}</button> : <span className={`font-semibold ${cls}`}>{fname(id)}</span>);
  const teamCol: DeskCol<BlockPlayer> = { key: "team", label: "Team", w: 150, left: true, className: "!whitespace-normal", cell: (p) => teamName(p.fid), sort: (p) => fname(p.fid), asc: true };
  const table = (rows: BlockPlayer[], pitchers: boolean) => rows.length > 0 && <StatTable head={pitchers ? "Pitcher" : "Hitter"} rows={rows} leads={leads} cats={pitchers ? cats.pit : cats.hit} statW={statW} span={cats.span} tail={offer} nameW={nameW} plainHead tall />;
  const allCols = [teamCol, ...leads];
  return (
    <div>
      {me && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-5 py-2 text-[13px]">
          <span className="font-semibold">Your Block</span>
          <span className="min-w-0 flex-1 text-muted-foreground">{myNames.length ? myNames.join(", ") : "Nobody from your team is on the block."}{mine?.wants ? ` Wants: ${mine.wants}` : ""}</span>
          <SmallButton variant="outline" onClick={() => setEditing(true)}>{myNames.length ? "Edit My Block" : "Put Players on the Block"}</SmallButton>
        </div>
      )}
      <div className="flex items-center gap-3 border-b border-border px-5 py-2.5">
        <Segmented label="Trade Block view" items={[{ key: "team", label: "By Team" }, { key: "all", label: "All Players" }]} active={view} onChange={setView} />
        {view === "all" && <Segmented label="Hitters or pitchers" items={[{ key: "H", label: "Hitters" }, { key: "P", label: "Pitchers" }]} active={kind} onChange={setKind} />}
      </div>
      {isLoading && <Loading pad="px-5" />}
      {error && <LoadError pad="px-5" error={error} retry={() => refetch()} />}
      {!isLoading && !error && everyone.length === 0 && <div className="px-5 py-4 text-[13px] text-muted-foreground">{team === "all" ? "No players on the block yet." : `${fname(team)} has nobody on the block.`}</div>}
      {view === "team" && teams.map((t) => (
        <section key={t.fid} aria-label={fname(t.fid)} className="grid grid-cols-[214px_minmax(0,1fr)] border-b border-[#C7CFDA] last:border-b-0 dark:border-border" data-testid="block-team">
          <div className="border-r border-border bg-muted/50 px-5 py-4 text-[13px]">
            <div className="flex items-center gap-2.5"><Avatar text={teamInitials(fname(t.fid))} src={ctx.franchises.find((f) => f.id === t.fid)?.logoUrl} size={40} textSize={13} />{teamName(t.fid, "min-w-0")}</div>
            {t.wants && <div className="mt-2.5"><span className="block text-[12px] text-muted-foreground">Wants</span><b className="font-semibold">{t.wants}</b></div>}
            {t.note && <div className="mt-1 text-muted-foreground">{t.note}</div>}
            {onPropose && <SmallButton variant="outline" className="mt-3" onClick={() => onPropose(t.fid)}>Propose Trade</SmallButton>}
          </div>
          <div className="min-w-0">{table(t.players.filter((p) => !p.pitcher), false)}{table(t.players.filter((p) => p.pitcher), true)}</div>
        </section>
      ))}
      {view === "all" && everyone.length > 0 && (() => {
        const rows = everyone.filter((p) => !!p.pitcher === (kind === "P"));
        if (!rows.length) return <div className="px-5 py-4 text-[13px] text-muted-foreground">No {kind === "P" ? "pitchers" : "hitters"} on the block.</div>;
        return <StatTable head={kind === "P" ? "Pitcher" : "Hitter"} rows={sortPlayers(rows, sort, allCols)} leads={allCols} cats={kind === "P" ? cats.pit : cats.hit} statW={statW} span={cats.span} tail={offer} sort={sort} onSort={setSort} tall />;
      })()}
      {editing && me && <MyBlockDialog leagueId={ctx.leagueId} myFranchiseId={me} block={mine} queryKey={key} onClose={() => setEditing(false)} />}
    </div>
  );
}
