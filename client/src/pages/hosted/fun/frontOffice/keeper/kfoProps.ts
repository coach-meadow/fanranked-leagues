/**
 * What every view of the keeper Front Office is handed, and the little the views share: a player's line under his
 * name and the groups over a table's columns.
 */
import type { ReactNode } from "react";
import type { KeeperFrontOffice, KfoPlayer } from "@shared/hosted/foKeeperTypes";
import { posList } from "@shared/hosted/playerPositions";
import type { KeeperView } from "../foRoute";
import type { SetFoPlace } from "../useFoRoute";
import type { Col, KdFmt } from "../kdParts";
import type { Ranker } from "../RankBy";

export interface KfoProps {
  page: KeeperFrontOffice;
  leagueId: string;
  /** The page's query key: read again after a save. */
  pageKey: string;
  f: KdFmt;
  /** The season picked, as an index into the seasons shown; the team picked. */
  si: number;
  teamId: string;
  setPlace: SetFoPlace<KeeperView>;
  rk: Ranker;
  /** How an age prints, where the provider sets one (the synced look: "Age 33.4"); absent, "Age 33". */
  ageLabel?: (age: number) => string;
}

/** playerLine with the age as the Front Office's provider prints it (KfoProps.ageLabel). */
export function playerLineFor(fo: Pick<KfoProps, "ageLabel">, p: Pick<KfoPlayer, "positions" | "age">, ...extra: (string | null | undefined | false)[]): string {
  const age = p.age == null ? null : fo.ageLabel ? fo.ageLabel(p.age) : `Age ${p.age}`;
  return [posList(p.positions).join(", "), age, ...extra].filter(Boolean).join(" · ");
}

/** The orange P and the purple M beside a player's name (ProspectMarks), as the server sent them. */
export const kfoMarks = (p: Pick<KfoPlayer, "prospectMark" | "minorsMark">) => ({ prospect: p.prospectMark, inMinors: p.minorsMark });

/** A column that belongs to a named group of columns. */
export type GCol<R> = Col<R> & { g?: string };

/** The group row over a table: each run of columns that share a group, the first of each run ruled on its left. */
export function groupsOf<R>(cols: readonly GCol<R>[]): { span: number; sep?: boolean; label?: ReactNode }[] {
  const out: { span: number; sep?: boolean; label?: ReactNode; g: string }[] = [];
  for (const c of cols) {
    const g = c.g ?? "";
    const last = out[out.length - 1];
    if (last && last.g === g) last.span++;
    else out.push({ span: 1, sep: out.length > 0, label: g || undefined, g });
  }
  return out.map(({ g: _g, ...x }) => x);
}

/** The first column of each group carries the rule on its left. */
export function withGroupRules<R>(cols: GCol<R>[]): GCol<R>[] {
  return cols.map((c, i) => ({ ...c, sep: i > 0 && (c.g ?? "") !== (cols[i - 1].g ?? "") }));
}
