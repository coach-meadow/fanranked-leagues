/**
 * Custom roster column values on the team page. A column the
 * viewer may edit shows an input that saves when it loses focus or on Enter;
 * anyone else reads the value. Values are keyed by player on the server, so
 * they follow him across teams.
 */
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/errMsg";
import { invalidateLeague } from "./leagueKeys";
import { formatColumnValue, type RosterColumn } from "@shared/hosted/rosterColumns";

export type ShownColumn = RosterColumn & { editable?: boolean };

export function ColumnValueInput({ leagueId, playerId, col, value, className = "" }: { leagueId: string; playerId: string; col: ShownColumn; value: string | number | null | undefined; className?: string }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const initial = value == null ? "" : String(value);
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setText(initial); }, [initial]);
  if (!col.editable) return <span className={`whitespace-normal break-words ${className}`}>{formatColumnValue(col, value ?? null)}</span>;
  const save = async () => {
    if (text === initial || busy) return;
    setBusy(true);
    try {
      await apiRequest("PUT", `/api/hosted/leagues/${leagueId}/fun/roster-columns/value`, { playerId, columnId: col.id, value: text });
      await invalidateLeague(qc, leagueId);
    } catch (e: any) { toast({ title: `${col.label} not saved`, description: errMsg(e), variant: "destructive" }); setText(initial); }
    finally { setBusy(false); }
  };
  return (
    <input
      type={col.kind === "number" ? "number" : col.kind === "date" ? "date" : "text"}
      value={text}
      disabled={busy}
      aria-label={col.label}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setText(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") { setText(initial); (e.target as HTMLInputElement).blur(); } }}
      className={`h-7 w-full min-w-0 rounded border border-border bg-background px-1.5 text-[12px] ${className}`}
    />
  );
}

/** Phone: one small line under the player's stats, "Notes: rebuild piece · Signed: Mar 1, 2027". Values only; editing sits in the row menu. */
export function ColumnLine({ columns, values }: { columns: ShownColumn[]; values: Record<string, string | number> | null | undefined }) {
  const parts = columns.map((c) => ({ c, v: values?.[c.id] })).filter((x) => x.v != null && x.v !== "");
  if (!parts.length) return null;
  return (
    <div className="flex flex-wrap gap-x-2 text-[11px] leading-tight text-muted-foreground">
      {parts.map(({ c, v }) => <span key={c.id}><span className="font-semibold">{c.label}:</span> {formatColumnValue(c, v)}</span>)}
    </div>
  );
}
