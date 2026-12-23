/**
 * The Front Office's place in the address bar (./foRoute holds the rules). A view change takes a history entry, so
 * Back returns to the last view; a season or team change rewrites the entry it is on.
 */
import { useCallback, useEffect, useMemo } from "react";
import { foPlaceFrom, foPlaceSearch, foRouteFrom, foSearch, type FoPlace, type FoRoute } from "./foRoute";
import { hereWith, useLinkSearch } from "../linkSearch";

const FO_ROUTE_EVENT = "fr:front-office-route";

export type SetFoRoute = (next: Partial<FoRoute>, opts?: { push?: boolean }) => void;

/** Writes the link, as a new entry (`push`) or over this one, and tells the screens reading it; the same link again is
 *  no write. */
function writeSearch(search: string, push?: boolean): void {
  if (search === window.location.search) return;
  if (push) window.history.pushState({ ...(window.history.state ?? {}) }, "", hereWith(search));
  else window.history.replaceState(window.history.state, "", hereWith(search));
  window.dispatchEvent(new Event(FO_ROUTE_EVENT));
}

/** `next` written over the Front Office's place in the link, as a new entry (`push`) or over this one. */
export function writeFoRoute(next: Partial<FoRoute>, opts: { push?: boolean } = {}): void {
  try {
    writeSearch(foSearch(window.location.search, { ...foRouteFrom(window.location.search), ...next }), opts.push);
  } catch { /* no window */ }
}

/** The Front Office's place, and a setter that writes it over the current one. */
export function useFoRoute(): [FoRoute, SetFoRoute] {
  const search = useLinkSearch(FO_ROUTE_EVENT);
  const route = useMemo(() => foRouteFrom(search), [search]);
  const setRoute = useCallback<SetFoRoute>((next, opts) => writeFoRoute(next, opts), []);
  return [route, setRoute];
}

export type SetFoPlace<V extends string> = (next: Partial<FoPlace<V>>, opts?: { push?: boolean }) => void;

/** `next` written over a keeper or dynasty Front Office's place in the link (its own `views`). */
export function writeFoPlace<V extends string>(views: readonly V[], next: Partial<FoPlace<V>>, opts: { push?: boolean } = {}): void {
  try {
    writeSearch(foPlaceSearch(window.location.search, { ...foPlaceFrom(window.location.search, views), ...next }, views), opts.push);
  } catch { /* no window */ }
}

/** A keeper or dynasty Front Office's place among its own `views` (a constant list), and its setter. */
export function useFoPlace<V extends string>(views: readonly V[]): [FoPlace<V>, SetFoPlace<V>] {
  const search = useLinkSearch(FO_ROUTE_EVENT);
  const place = useMemo(() => foPlaceFrom(search, views), [search, views]);
  const setPlace = useCallback<SetFoPlace<V>>((next, opts) => writeFoPlace(views, next, opts), [views]);
  return [place, setPlace];
}

/** A link that names a season, a team or a view the page does not have is put right to where the page landed (`at`), so
 *  a copied link says what shows. */
export function usePutRight<P extends { view: string; season: number | null; team: string | null }>(at: P, asked: P, write: (next: Pick<P, "view" | "season" | "team">) => void): void {
  const stale = at.season !== asked.season || at.team !== asked.team || at.view !== asked.view;
  useEffect(() => { if (stale) write({ view: at.view, season: at.season, team: at.team }); }, [stale]); // eslint-disable-line react-hooks/exhaustive-deps
}
