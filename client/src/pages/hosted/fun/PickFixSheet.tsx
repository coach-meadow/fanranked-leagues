/**
 * Fix a traded pick: an imported pick names only its round
 * and original team, so the player it became is read from the draft, and
 * sometimes that is a guess or nothing at all. The commissioner answers it
 * here: the likely players first (FanRanked's guess, the original team's slot,
 * what the holder and the original team took in that round, that year and the
 * next), then a search of every player, then "Pick Wasn't Used". An answer
 * counts everywhere at once: the report, the cards, the balances.
 *
 * PicksNeedALook is the commissioner's list in Settings, History Tools (Oct
 * 14 2026; it was a box at the top of League History), and PicksNeedALookLine
 * the one line League History's Trades view keeps for the commissioner, with a
 * link there. FixPickLink is the small Fix beside a guessed pick on a card or a
 * report.
 */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { buildingQuery, showLoadError } from "./buildingQuery";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/errMsg";
import { Sheet, inputCls } from "./Sheet";
import { LoadError, SmallButton } from "./AppShell";
import { invalidateLeague } from "./leagueKeys";
import { useDebounced } from "./useDebounced";
import { SettingsLink } from "./SetupChecklist";
import { PICK_FIXES_HREF } from "@shared/hosted/whatsNew";

interface Answer { ref: string; name: string; playerId: string | null; year: number; pickNo: number; by: string; why: string }
export interface PickItem {
  pick: string; year: number; round: number; status: "guess" | "missing" | "confirmed" | "certain" | "pending"; label: string; holder: string; original: string;
  current: { name: string | null; note: string | null; unused: boolean };
  answers: Answer[];
  trades: { id: string; at: string; date: string; from: string; to: string }[];
}
interface PicksResponse { building?: boolean; refreshing?: boolean; message?: string; picks: PickItem[]; open: number }

const picksKey = (leagueId: string, pick?: string) => `/api/hosted/leagues/${leagueId}/trade-history/picks${pick ? `?pick=${encodeURIComponent(pick)}` : ""}`;

const statusText = (p: PickItem) =>
  p.status === "confirmed" ? (p.current.unused ? "Confirmed: not used" : `Confirmed: ${p.current.name ?? "a player"}`)
  : p.status === "guess" ? `Best guess: ${p.current.name ?? "a player"}`
  : p.status === "certain" ? `From the draft: ${p.current.name ?? "a player"}`
  : p.current.note ?? "No player found";

/** The Fix sheet for one pick. Loads the pick's likely answers itself, so any card can open it by the pick's key. */
export function PickFixSheet({ leagueId, pick, onClose }: { leagueId: string; pick: string; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const q = useQuery<PicksResponse>({ queryKey: [picksKey(leagueId, pick)], ...buildingQuery });
  const [text, setText] = useState("");
  const term = useDebounced(text.trim(), 250);
  const search = useQuery<{ players: { id: string; name: string; team: string | null; positions: string[] }[] }>({
    queryKey: [`/api/hosted/leagues/${leagueId}/trade-history/picks/search?q=${encodeURIComponent(term)}`], enabled: term.length >= 2,
  });
  const [busy, setBusy] = useState(false);
  const item = q.data?.picks?.[0];
  const save = async (body: Record<string, unknown>, done: string) => {
    setBusy(true);
    try {
      await apiRequest("POST", `/api/hosted/leagues/${leagueId}/trade-history/picks`, { pick, ...body });
      toast({ title: done });
      // The answered pick leaves Picks Need a Look at once; the rebuild that follows fills in the rest.
      if (body.clear !== true) qc.setQueryData<PicksResponse>([picksKey(leagueId)], (old) => (old && !old.building ? { ...old, picks: old.picks.map((p) => (p.pick === pick ? { ...p, status: "confirmed" as const } : p)) } : old));
      invalidateLeague(qc, leagueId, "/trade-history");
      onClose();
    } catch (e) { toast({ title: "Not saved", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <Sheet title="Fix This Pick" onClose={onClose}>
      {q.isLoading || q.data?.building ? <p className="text-[13px] text-muted-foreground">Loading the pick.</p>
        : !item ? <p className="text-[13px] text-muted-foreground">That pick is not in the league's history.</p>
        : (
          <div className="text-[13px]">
            <div className="font-semibold">{item.label}</div>
            <div className="text-muted-foreground">Held by {item.holder} at the draft. {statusText(item)}.</div>
            {item.trades.length > 0 && (
              <ul className="mt-1.5 grid gap-0.5 text-[12px] text-muted-foreground">
                {item.trades.map((t) => <li key={t.id}><span className="tabular-nums">{t.date}</span>: {t.from} to {t.to}</li>)}
              </ul>
            )}
            <div className="mt-3 text-[11px] font-bold text-muted-foreground">Likely Answers</div>
            {item.answers.length ? (
              <ul className="mt-1 grid gap-1.5">
                {item.answers.map((a) => (
                  <li key={a.ref}>
                    <button type="button" disabled={busy} onClick={() => save({ ref: a.ref, name: a.name }, `${item.label}: ${a.name}`)} className="flex w-full items-start justify-between gap-2 rounded-md border border-border px-3 py-2 text-left hover:bg-muted disabled:opacity-50">
                      <span className="min-w-0"><span className="block font-semibold">{a.name}</span><span className="block text-[12px] text-muted-foreground">{a.why}, pick <span className="tabular-nums">{a.pickNo}</span> by {a.by}</span></span>
                      <span className="shrink-0 pt-0.5 text-[12px] font-bold text-primary">Use</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-1 text-[12px] text-muted-foreground">The imported drafts show no player for this round. Search for him below.</p>}
            <div className="mt-3 text-[11px] font-bold text-muted-foreground">Someone Else</div>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search a player" className={`${inputCls} mt-1`} />
            {term.length >= 2 && (
              <ul className="mt-1 grid gap-1">
                {(search.data?.players ?? []).map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2">
                    <span className="min-w-0">{p.name} <span className="text-muted-foreground">{[p.team, p.positions.join("/")].filter(Boolean).join(", ")}</span></span>
                    <SmallButton size="xs" disabled={busy} onClick={() => save({ playerId: p.id, name: p.name }, `${item.label}: ${p.name}`)}>Use</SmallButton>
                  </li>
                ))}
                {search.data && search.data.players.length === 0 && <li className="text-[12px] text-muted-foreground">No player by that name.</li>}
              </ul>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              <SmallButton variant="outline" disabled={busy} onClick={() => save({ unused: true }, `${item.label}: not used`)}>Pick Wasn't Used</SmallButton>
              {item.status === "confirmed" && <SmallButton variant="ghost" disabled={busy} onClick={() => save({ clear: true }, `${item.label}: back to the draft's reading`)}>Undo My Answer</SmallButton>}
            </div>
          </div>
        )}
    </Sheet>
  );
}

/** "Fix" beside a pick; the sheet it opens is its own component (never a Sheet defined inside another). */
export function FixPickLink({ leagueId, pick, label = "Fix" }: { leagueId: string; pick: string; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={(e) => { e.stopPropagation(); setOpen(true); }} className="ml-1 font-bold text-primary underline-offset-2 hover:underline">{label}</button>
      {open && <PickFixSheet leagueId={leagueId} pick={pick} onClose={() => setOpen(false)} />}
    </>
  );
}

const SHOW = 6;

/** The picks still to answer: read as a guess or not found (the server lists answered ones too, to change them). */
const needALook = (d: PicksResponse | undefined) => (d && !d.building ? d.picks.filter((p) => p.status !== "confirmed") : []);

/** The commissioner's list in Settings, History Tools: picks read as a guess or not found, most traded first. The
 *  section draws the heading. */
export function PicksNeedALook({ leagueId, compact }: { leagueId: string; compact: boolean }) {
  const q = useQuery<PicksResponse>({ queryKey: [picksKey(leagueId)], ...buildingQuery });
  const [fix, setFix] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const pad = compact ? "px-4" : "px-6";
  if (showLoadError(q)) return <LoadError pad={pad} error={q.error} retry={() => q.refetch()} />;
  if (!q.data || q.data.building) return <p className={`${pad} py-3 text-[13px] text-muted-foreground`}>Reading the league's trades. This fills in by itself.</p>;
  const open = needALook(q.data);
  if (!open.length) return <p className={`${pad} py-3 text-[13px] text-muted-foreground`}>No traded picks need a look. A pick from an imported draft that reads as a guess, or names no player, shows here until you answer it.</p>;
  const shown = all ? open : open.slice(0, SHOW);
  return (
    <div className="pb-2">
      <p className={`${pad} pb-1 pt-3 text-[12px] text-muted-foreground`}><span className="font-semibold text-foreground tabular-nums">{open.length}</span> {open.length === 1 ? "pick" : "picks"} to answer. The imported drafts name a pick's round and original team, not its player, so these were read as a guess or not found; each counts $0 or the guess until you answer it.</p>
      <ul>
        {shown.map((p) => (
          <li key={p.pick} className={`flex items-start justify-between gap-3 border-t border-border/70 ${pad} py-2 first:border-t-0`}>
            <span className="min-w-0 text-[13px]"><span className="font-semibold">{p.label}</span><span className="block text-[12px] text-muted-foreground">Held by {p.holder}. {statusText(p)}. In {p.trades.length} trade{p.trades.length === 1 ? "" : "s"}.</span></span>
            <SmallButton size="xs" variant="outline" onClick={() => setFix(p.pick)}>Fix</SmallButton>
          </li>
        ))}
      </ul>
      {open.length > SHOW && <div className={`${pad} pt-1`}><SmallButton size="xs" variant="ghost" onClick={() => setAll((x) => !x)}>{all ? "Show Fewer" : `Show all ${open.length}`}</SmallButton></div>}
      {fix && <PickFixSheet leagueId={leagueId} pick={fix} onClose={() => setFix(null)} />}
    </div>
  );
}

/** League History's Trades view: one muted line for the commissioner while picks need a look, with a link
 *  to them in History Tools. The page asks for it only for the commissioner (the read is commissioner only).
 */
export function PicksNeedALookLine({ leagueId }: { leagueId: string }) {
  const q = useQuery<PicksResponse>({ queryKey: [picksKey(leagueId)], ...buildingQuery });
  const n = needALook(q.data).length;
  if (!n) return null;
  return <p className="mt-1 text-[12px] text-muted-foreground" role="status"><span className="tabular-nums">{n}</span> traded {n === 1 ? "pick needs" : "picks need"} a look. Answer {n === 1 ? "it" : "them"} in <SettingsLink href={PICK_FIXES_HREF}>History Tools</SettingsLink>.</p>;
}
