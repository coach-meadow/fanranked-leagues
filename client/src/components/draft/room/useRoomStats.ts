import { useCallback, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useMockProjections, type MockProjections } from "@/lib/mockDraft/useMockProjections";
import { ledgerBook } from "@shared/mockDraft/formatImpact";
import { projectionRequestFor } from "@shared/mockDraft/pickImpact";
import type { DraftConfig } from "@shared/mockDraft/types";
import { DEFAULT_VALUE_VIEW, type ValueView } from "@shared/baseball/valueViews";
import {
  dollarColumnLabel, dollarRanks, roomDollarBook, seasonDollarBook, lastSeasonsLedgerBook, roomStatColumns, seasonLedgerBook, statSourceLabel, statSourceOptions,
  type AllLayout, type LastSeasonsLike, type LeagueDollarsLike, type LedgerBook, type RoomStatColumns, type SeasonValuesLike, type StatSource, type StatSourceOption,
} from "@shared/mockDraft/statsTable";

export type { StatSource, StatSourceOption } from "@shared/mockDraft/statsTable";

export interface RoomStats {
  columns: RoomStatColumns;
  options: StatSourceOption[];
  source: StatSource;
  setSource: (s: StatSource) => void;
  /** The chosen source's lines by pool id, in ledger keys. */
  book: LedgerBook;
  /** The chosen source's label ("2027 Projections"; Last 3 Years names its seasons, "2024 to 2026 Stats"). */
  label: string;
  loading: boolean;
  /** All's Split | One List switch, remembered on this device. */
  layout: AllLayout;
  setLayout: (l: AllLayout) => void;
  /** Frank's projection lines and dollars as the request answered them (the Pick Impact book, room/useLeagueImpact.ts). */
  projections?: MockProjections;
  /** The $ column's header ("2027 $"), null until the projections say which season they are. */
  dollarLabel?: string | null;
  /**
   * The "2027 $" column's dollars by pool id: in a league's room the league player card's next-season
   * value (GET /api/hosted/drafts/:id/league-dollars), else Frank's dollars for the room's shape (`projections`).
   * Pick Impact keeps reading `projections`.
   */
  dollars?: ReadonlyMap<string, number>;
  /**
   * The table's Value columns: they follow the Stats source. On the projections (and Last 3 Years,
   * which has no dollars of its own) they are Frank's projected dollars; on the season's stats they are what that season
   * earned, by the read the manager picks (Gross, Rate or Net: `view`, null where there is one read only). `ranks` is
   * each player's place by those dollars.
   */
  value?: { label: string; byId: ReadonlyMap<string, number>; ranks: ReadonlyMap<string, number>; view: ValueView | null; setView: (v: ValueView) => void } | null;
  /** Every source's lines, for the player card's table; each loads once something asks for all of them. */
  sources?: { key: StatSource; label: string; book: LedgerBook; loading: boolean }[];
}

const HOUR = 60 * 60 * 1000;
const LAYOUT_KEY = "fr-room-all-layout";
/** Last 3 Years: the same answer for every room, so the URL is the whole query key (the default fetcher reads it). */
const LAST_SEASONS_URL = "/api/projections/last-3-years";

/** All's Split | One List, per device (Split until a manager picks One List; a private window or blocked storage reads Split). */
function useAllLayout(): [AllLayout, (l: AllLayout) => void] {
  const [layout, setOwn] = useState<AllLayout>(() => {
    try { return localStorage.getItem(LAYOUT_KEY) === "one" ? "one" : "split"; } catch { return "split"; }
  });
  const set = useCallback((l: AllLayout) => {
    setOwn(l);
    try { localStorage.setItem(LAYOUT_KEY, l); } catch { /* storage blocked: the choice holds for this visit */ }
  }, []);
  return [layout, set];
}

/**
 * The live room's stat lines (season leagues, Nov 1 2026), fetched once per room and cached for an hour, never per
 * pick. Projections are Frank's own (the Mock Draft Machine's public Player Values call, the same request and cache
 * as the mock for the same league shape); season stats are the same call's year-to-date lines, and Last 3 Years the
 * last three completed seasons combined on the server (GET /api/projections/last-3-years), each loaded only when the
 * manager picks it. External projections never come here. Null input (another room) asks for nothing.
 */
/**
 * The last season's real stats and earned dollars for a baseball league's shape (the public Player Values call with
 * basis "actuals"), asked for only while `enabled`, cached an hour per league shape. The league room's Stats menu and
 * the DraftMachine's 2026 Stats columns share this one request and cache.
 */
export function useSeasonStats(config: Pick<DraftConfig, "teams" | "slots" | "sport"> | null, enabled: boolean) {
  const req = config && config.sport === "baseball" ? projectionRequestFor(config) : null;
  const key = req ? `${req.config.teams}:${req.config.rosterHitters}:${req.config.rosterPitchers}` : "off";
  return useQuery<SeasonValuesLike>({
    queryKey: ["draft-room-season-stats", key],
    queryFn: async () => (await apiRequest("POST", "/api/projections/player-values", { basis: "actuals", config: req!.config })).json(),
    enabled: !!req && enabled,
    staleTime: HOUR,
  });
}

/**
 * A league room's "2027 $" in the league's own settings (the league card's value), asked once per room and kept half an
 * hour: apart from the pool, which the room reads after every pick. Null draft id asks for nothing.
 */
function useLeagueDollars(draftId: string | null) {
  return useQuery<LeagueDollarsLike>({
    queryKey: [`/api/hosted/drafts/${draftId}/league-dollars`],
    enabled: !!draftId,
    staleTime: 30 * 60 * 1000,
  });
}

export function useRoomStats(input: { config: Pick<DraftConfig, "teams" | "slots" | "sport">; scoring: unknown; draftId?: string | null } | null, allSources = false): RoomStats | null {
  const on = !!input && input.config.sport === "baseball";
  const proj = useMockProjections(on ? input!.config : null);
  const leagueDraft = on ? input!.draftId ?? null : null;
  const league = useLeagueDollars(leagueDraft);
  const leaguePending = !!leagueDraft && league.isLoading;
  const room = useMemo(() => roomDollarBook({ season: proj.season, dollars: proj.dollars }, league.data, leaguePending), [proj.season, proj.dollars, league.data, leaguePending]);
  // Answered, with no season: a league site with no FanRanked key has no projections, so its room opens on real stats.
  const noProjections = !!proj.raw && proj.season == null;
  // A league site's projections are stats alone, so without dollars from another source the room has no $ column.
  const noDollars = !!proj.raw && proj.dollars.size === 0 && room.byId.size === 0;
  const [picked, setSource] = useState<StatSource | null>(null);
  const source: StatSource = picked ?? (noProjections ? "season" : "projections");
  const [layout, setLayout] = useAllLayout();
  const season = useSeasonStats(on ? input!.config : null, source === "season" || allSources);
  const last3 = useQuery<LastSeasonsLike>({ queryKey: [LAST_SEASONS_URL], enabled: on && (source === "last3" || allSources), staleTime: HOUR });
  const scoring = input?.scoring;
  const columns = useMemo(() => roomStatColumns(scoring), [scoring]);
  // ledgerBook's lines are projectedLedgerLine's StatLines (its PlayerLines type is the looser projection shape).
  const projBook = useMemo(() => ledgerBook(proj.book) as LedgerBook, [proj.book]);
  const seasonBook = useMemo(() => seasonLedgerBook(season.data), [season.data]);
  const lastBook = useMemo(() => lastSeasonsLedgerBook(last3.data), [last3.data]);
  const [valueView, setValueView] = useState<ValueView>(DEFAULT_VALUE_VIEW);
  const seasonDollars = useMemo(() => seasonDollarBook(season.data, valueView), [season.data, valueView]);
  const earned = source === "season";
  const valueById = earned ? seasonDollars : room.byId;
  const valueRanks = useMemo(() => dollarRanks(valueById), [valueById]);
  if (!on) return null;
  const options = statSourceOptions({ projSeason: proj.season, projBasis: proj.basis, statsSeason: season.data?.season, noProjections });
  const valueLabel = dollarColumnLabel(earned ? season.data?.season ?? (proj.season != null && proj.basis === "preseason" ? proj.season - 1 : proj.season) : room.season);
  return {
    columns,
    dollarLabel: noDollars ? null : dollarColumnLabel(room.season),
    dollars: room.byId,
    value: valueLabel && !(noDollars && valueById.size === 0) ? { label: valueLabel, byId: valueById, ranks: valueRanks, view: earned ? valueView : null, setView: setValueView } : null,
    sources: options.map((o) => ({
      key: o.key, label: o.label,
      book: o.key === "season" ? seasonBook : o.key === "last3" ? lastBook : projBook,
      loading: o.key === "season" ? season.isLoading : o.key === "last3" ? last3.isLoading : proj.loading,
    })),
    options,
    source,
    setSource,
    book: source === "season" ? seasonBook : source === "last3" ? lastBook : projBook,
    label: statSourceLabel(options, source, last3.data?.seasons),
    loading: source === "season" ? season.isLoading : source === "last3" ? last3.isLoading : proj.loading,
    layout,
    setLayout,
    projections: proj,
  };
}
