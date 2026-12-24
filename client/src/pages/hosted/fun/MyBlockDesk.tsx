/** My Trade Block on desktop: the viewer's roster with every league category, what they want back, and the note. */
import { Loading, LoadError, SmallButton } from "./AppShell";
import { FrameBand, FrameTabs } from "./leagueFrame";
import { useMyBlock, WANT_CHIPS, type MyBlockProps } from "./myBlock";
import { inputCls } from "./Sheet";
import { deskCats, NavyDialog, PickMark, slotCol, StatTable, useNameWidth, useStatWidth, type DeskCol, type DeskPlayer } from "./tradeDesk";
import { money, rankText } from "./tradeRows";

export function MyBlockDialog(props: MyBlockProps) {
  const b = useMyBlock(props);
  const cats = deskCats(b.hitCats, b.pitCats);
  const statW = useStatWidth(b.all.filter((p) => !p.minors), cats, { pad: 18, min: 50 });
  const nameW = useNameWidth(b.all, true);
  const leads: DeskCol<DeskPlayer>[] = [
    slotCol(),
    { key: "rank", label: "Rank", w: 62, className: "text-muted-foreground", cell: (p) => rankText(p.rank) },
    { key: "dollars", label: b.dollarsHead, w: 74, className: "font-semibold", cell: (p) => money(p.dollars) },
  ];
  // The minors show one rank, the prospect rank, so they read in its order.
  const byProspect = (rows: any[]) => [...rows].sort((x, y) => (x.prospect?.rank ?? Infinity) - (y.prospect?.rank ?? Infinity) || 0);
  const minors: DeskCol<any>[] = [
    slotCol(), { key: "age", label: "Age", w: 90, cell: (p) => p.age ?? "-" }, { key: "eta", label: "ETA", w: 90, cell: (p) => p.eta ?? "-" },
    { key: "prospect", label: "Prospect Rank", w: 120, cell: (p) => rankText(p.prospect?.rank) },
  ];
  const pick = { on: (id: string) => b.players.has(id), toggle: b.toggle, label: (p: DeskPlayer, on: boolean) => `${on ? "Take" : "Put"} ${p.name} ${on ? "off" : "on"} the block` };
  return (
    <NavyDialog title="My Trade Block" onClose={props.onClose} width={1080}
      info={<><span>Check a player to put him on the block. Only the players you pick show to the league.</span><span><b>Rank</b> and <b>{b.dollarsHead}</b>: where the player finished {b.season ?? "this season"} and the dollars he earned in this league's categories.</span></>}
      foot={<>
        <span className="shrink-0 font-semibold">{b.players.size} on the block</span>
        <span className="min-w-0 flex-1 text-muted-foreground">{b.pickedNames.join(", ")}</span>
        <SmallButton variant="outline" onClick={props.onClose}>Cancel</SmallButton>
        <SmallButton onClick={b.save} disabled={b.saving}>{b.saving ? "Saving" : "Post Block"}</SmallButton>
      </>}>
      <FrameTabs label="Which players" items={b.tabs.map((t) => ({ key: t.key, label: `${t.label} ${t.n}` }))} active={b.tab} onChange={b.setTab} />
      {b.q.isLoading && <Loading pad="px-5" />}
      {b.q.error && <LoadError pad="px-5" error={b.q.error} retry={() => b.q.refetch()} />}
      {b.shown.map((g) => (
        <section key={g.key} aria-label={g.title}>
          <FrameBand><span className="mr-auto">{g.title}</span><span className="font-normal text-muted-foreground">{g.key === "M" ? "Age, ETA and Prospect Rank" : b.season ? `${b.season} season` : "Season"}</span></FrameBand>
          <StatTable head="Player" rows={g.key === "M" ? byProspect(g.rows) : g.rows} nameW={nameW} leads={g.key === "M" ? minors : leads} cats={g.key === "M" ? [] : g.key === "P" ? cats.pit : cats.hit} statW={statW} span={g.key === "M" ? 0 : cats.span} pick={pick} plainHead />
        </section>
      ))}
      <div className="grid grid-cols-[130px_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5 border-t border-border bg-muted/50 px-5 py-4">
        <span className="text-[12px] font-semibold text-muted-foreground">What You Want Back</span>
        <div className="flex flex-wrap gap-x-5 gap-y-2" role="group" aria-label="What You Want Back">
          {WANT_CHIPS.map((c) => <button key={c} type="button" role="checkbox" aria-checked={b.chips.has(c)} data-no-touch-target onClick={() => b.toggleChip(c)} className="inline-flex items-center gap-2 text-[13px]"><PickMark on={b.chips.has(c)} />{c}</button>)}
        </div>
        <span className="text-[12px] font-semibold text-muted-foreground">Anything Else</span>
        <input value={b.wantsText} onChange={(e) => b.setWantsText(e.target.value)} placeholder="A controllable starter, a 2027 first" maxLength={240} className={inputCls} aria-label="Anything else you want back" />
        <span className="text-[12px] font-semibold text-muted-foreground">Note</span>
        <input value={b.note} onChange={(e) => b.setNote(e.target.value)} placeholder="Open to anything that helps this year" maxLength={500} className={inputCls} aria-label="Note" />
      </div>
    </NavyDialog>
  );
}
