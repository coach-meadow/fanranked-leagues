/**
 * The phone League tab's team table: a place, the team's picture and name, then number columns that all
 * take one width, whatever the header's length. Standings, Power Rankings, Lineup Grades and Draft Picks draw with it.
 */
import { Fragment, type ReactNode } from "react";
import { Avatar, FOCUS } from "../AppShell";
import { FRAME_TH, MY_ROW } from "../leagueFrame";
import { placeNumber } from "../LeagueStandingsCard";
import { teamInitials } from "../teamInitials";

export interface PhoneTeamRow {
  id: string;
  name: string;
  logo?: string | null;
  /** The letters in the picture where `name` is already short. */ initials?: string;
  /** Under the name: the record, the manager. */ sub?: ReactNode;
  /** The place, and whether it is lit (green) or muted. */ place?: ReactNode;
  lit?: boolean;
  mine?: boolean;
  /** The last team in the playoffs: a green rule under the row. */ cut?: boolean;
  /** One per column. */ cells: ReactNode[];
}

export function PhoneTeamTable({ cols, rows, groups, width, places = true, size = 30, onTeam }: {
  cols: ReactNode[];
  rows?: PhoneTeamRow[];
  /** Rows under named bands (divisions). */ groups?: { label: string | null; rows: PhoneTeamRow[] }[];
  /** Every number column's width in pixels: the widest value or header it holds. */ width: number;
  /** False for a table with no place column. */ places?: boolean;
  size?: number;
  onTeam?: (id: string) => void;
}) {
  const gs = groups ?? [{ label: null, rows: rows ?? [] }];
  const teamCols = places ? 2 : 1;
  const edge = (i: number) => (i === cols.length - 1 ? "pl-1 pr-2" : "px-1");
  return (
    <div className="overflow-x-auto">
      <table className="w-full table-fixed border-collapse text-[13px]">
        <colgroup>{places && <col style={{ width: 32 }} />}<col />{cols.map((_, i) => <col key={i} style={{ width: i === cols.length - 1 ? width + 4 : width }} />)}</colgroup>
        <thead>
          <tr>
            <th scope="col" colSpan={teamCols} className={`border-b py-2 pl-2 text-left align-bottom text-[12px] font-bold ${FRAME_TH.open}`}>Team</th>
            {cols.map((c, i) => <th key={i} scope="col" className={`border-b py-2 text-right align-bottom text-[12px] font-bold leading-tight ${edge(i)} ${FRAME_TH.open}`}>{c}</th>)}
          </tr>
        </thead>
        <tbody>
          {gs.map((g) => (
            <Fragment key={g.label ?? "all"}>
              {g.label && <tr><th scope="colgroup" colSpan={teamCols + cols.length} className="border-b border-border bg-muted/60 px-2 py-[7px] text-left text-[12px] font-semibold text-secondary dark:text-foreground">{g.label}</th></tr>}
              {g.rows.map((r, i) => {
                const line = r.cut ? "border-b-2 border-b-primary" : "border-b border-border/70";
                const team = (
                  <span className="flex min-w-0 items-center gap-2">
                    <Avatar text={r.initials ?? teamInitials(r.name)} src={r.logo} size={size} title={r.name} teamId={r.id} />
                    <span className="min-w-0 leading-tight">
                      <span className="block font-semibold text-primary [overflow-wrap:anywhere]">{r.name}</span>
                      {r.sub && <span className="mt-0.5 block text-[12px] font-normal tabular-nums text-muted-foreground">{r.sub}</span>}
                    </span>
                  </span>
                );
                return (
                  <tr key={r.id} className={r.mine ? MY_ROW : i % 2 ? "bg-card" : ""} data-testid="phone-team-row">
                    {places && <td className={`py-2 pl-2 ${line}`}>{placeNumber(r.place, r.lit ?? true)}</td>}
                    <td className={`py-2 pr-1 ${places ? "" : "pl-2"} ${line}`}>{onTeam ? <button type="button" data-no-touch-target="" onClick={() => onTeam(r.id)} className={`w-full rounded-sm text-left ${FOCUS}`}>{team}</button> : team}</td>
                    {r.cells.map((c, k) => <td key={k} className={`whitespace-nowrap py-2 text-right tabular-nums ${edge(k)} ${line}`}>{c}</td>)}
                  </tr>
                );
              })}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
