/**
 * The invite page's list of every team: it replaces the narrow Team You
 * Take Over dropdown and the Who's In grid. Each row is a team, its manager on the old host, its roster size and Open,
 * Taken or Yours; where the reader may choose (shared/hosted/join.ts canChooseTeam) the open rows are radio buttons.
 * The rows, columns and words come from inviteTeamList; this file only draws them. Long names wrap, never cut off.
 */
import type { InviteTeamList as List, InviteTeamRow } from "@shared/hosted/join";

const TAG: Record<InviteTeamRow["status"], { label: string; cls: string }> = {
  open: { label: "Open", cls: "bg-primary/10 text-primary" },
  taken: { label: "Taken", cls: "bg-muted text-muted-foreground" },
  yours: { label: "Yours", cls: "bg-primary/10 text-primary" },
};

function Radio({ on, none }: { on: boolean; none: boolean }) {
  return (
    <span aria-hidden className={`inline-flex h-[18px] w-[18px] items-center justify-center rounded-full border-2 ${none ? "border-transparent" : on ? "border-primary bg-background" : "border-[#b9c2cf] bg-background"}`}>
      {on && <span className="h-2 w-2 rounded-full bg-primary" />}
    </span>
  );
}

function Tag({ status }: { status: InviteTeamRow["status"] }) {
  const t = TAG[status];
  return <span className={`inline-flex h-5 items-center justify-center whitespace-nowrap rounded px-1.5 text-[11px] font-bold leading-none ${t.cls}`}>{t.label}</span>;
}

const rowCls = (r: InviteTeamRow) =>
  `grid w-full items-center gap-2.5 rounded-md border px-3 py-2 text-left text-[13.5px] ${r.chosen ? "border-primary bg-primary/5" : r.status === "taken" ? "border-dashed border-border bg-muted/40 text-muted-foreground" : "border-border bg-background"}`;

/**
 * `phone`: one line under each name ("Surman on Fantrax · 29 players") in place of the columns. `onChoose` takes a
 * choosable row's id.
 */
export function InviteTeamList({ list, phone = false, onChoose }: { list: List; phone?: boolean; onChoose: (id: string) => void }) {
  const cols = phone ? "20px minmax(0,1fr) auto" : ["20px", "minmax(0,1fr)", list.managerHeader ? "150px" : null, list.players ? "48px" : null, "52px"].filter(Boolean).join(" ");
  const choosing = list.rows.some((r) => r.choosable);
  const cells = (r: InviteTeamRow) => phone ? (
    <>
      <Radio on={r.chosen} none={!r.choosable && !r.chosen} />
      <span className="min-w-0 [overflow-wrap:anywhere]"><b className="font-semibold">{r.name}</b>{r.line && <span className="block text-[12px] font-normal text-muted-foreground">{r.line}</span>}</span>
      <Tag status={r.status} />
    </>
  ) : (
    <>
      <Radio on={r.chosen} none={!r.choosable && !r.chosen} />
      <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{r.name}</span>
      {list.managerHeader && <span className={`min-w-0 [overflow-wrap:anywhere] ${r.status === "taken" ? "" : "text-muted-foreground"}`}>{r.manager ?? ""}</span>}
      {list.players && <span className={`text-right tabular-nums ${r.status === "taken" ? "" : "text-muted-foreground"}`}>{r.players ?? ""}</span>}
      <span className="text-right"><Tag status={r.status} /></span>
    </>
  );
  return (
    <div data-testid="join-team-list">
      {list.help && <div className="text-[12px] text-muted-foreground">{list.help}</div>}
      {!phone && (
        <div className="mt-2.5 grid gap-2.5 px-3 pb-1 text-[11px] font-bold text-muted-foreground" style={{ gridTemplateColumns: cols }} aria-hidden>
          <span /><span>Team</span>{list.managerHeader && <span>{list.managerHeader}</span>}{list.players && <span className="text-right">Players</span>}<span />
        </div>
      )}
      <div className={`grid gap-1.5 ${phone ? "mt-2.5" : ""}`} role={choosing ? "radiogroup" : undefined} aria-label={choosing ? list.title : undefined}>
        {list.rows.map((r) => r.choosable ? (
          <button key={r.id} type="button" role="radio" aria-checked={r.chosen} onClick={() => onChoose(r.id)} className={`${rowCls(r)} ${phone ? "min-h-[56px]" : "min-h-[48px]"} hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary`} style={{ gridTemplateColumns: cols }} data-testid={`join-team-${r.id}`}>
            {cells(r)}
          </button>
        ) : (
          <div key={r.id} className={`${rowCls(r)} ${phone ? "min-h-[56px]" : "min-h-[48px]"}`} style={{ gridTemplateColumns: cols }} data-testid={`join-team-${r.id}`}>
            {cells(r)}
          </div>
        ))}
      </div>
    </div>
  );
}
