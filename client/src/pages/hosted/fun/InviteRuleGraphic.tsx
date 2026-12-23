/**
 * The small pictures in the invite page's rule tips: a sample week, every roster spot, the
 * lineup week, a minimum, the claim order, a trade's path, the season bar, the bracket and a draft board with keepers.
 * The values come built from shared/hosted/inviteRules.ts; this file only draws them.
 */
import type { InviteRuleGraphic as Graphic } from "@shared/hosted/inviteRules";

const cap = "mb-1 mt-2 text-[11px] font-bold text-muted-foreground first:mt-0";
const RESULT_CLS = { win: "bg-primary/10 text-primary", loss: "bg-destructive/10 text-destructive", tie: "bg-muted text-muted-foreground" } as const;
const SLOT_CLS = {
  hitter: "bg-secondary/10 text-secondary dark:text-foreground",
  pitcher: "bg-primary/10 text-primary",
  bench: "bg-muted text-muted-foreground",
  il: "bg-destructive/10 text-destructive",
  minors: "bg-amber-100 text-amber-800 dark:bg-amber-300/15 dark:text-amber-300",
} as const;
const LEGEND_DOT = { season: "bg-secondary/30", deadline: "bg-destructive", playoffs: "bg-secondary" } as const;

export function InviteRuleGraphic({ g }: { g: Graphic }) {
  switch (g.kind) {
    case "categories":
      return (
        <div>
          {g.groups.map((grp) => (
            <div key={grp.label}>
              <div className={cap}>{grp.label}</div>
              <div className="flex flex-wrap gap-1">
                {grp.cats.map((c) => (
                  <span key={c.label} className={`inline-flex h-[22px] items-center rounded px-1.5 text-[11px] font-bold ${c.result ? RESULT_CLS[c.result] : "bg-muted text-foreground"}`}>
                    {c.label}{c.lower && <span className="ml-0.5 font-semibold opacity-75" aria-label=", lower wins">↓</span>}
                  </span>
                ))}
              </div>
            </div>
          ))}
          {g.line && <div className="mt-2 rounded-md bg-card px-2 py-1.5 text-[12px] font-bold">Sample week: {g.line}</div>}
        </div>
      );
    case "slots":
      return (
        <div>
          {g.groups.map((grp) => (
            <div key={grp.label}>
              <div className={cap}>{grp.label}</div>
              <div className="flex flex-wrap gap-[3px]">
                {grp.slots.map((sl, i) => <span key={i} className={`inline-flex h-[22px] min-w-[30px] items-center justify-center rounded px-1 text-[10.5px] font-bold ${SLOT_CLS[sl.tone]}`}>{sl.label}</span>)}
              </div>
            </div>
          ))}
        </div>
      );
    case "week":
      return (
        <div className="grid grid-cols-7 gap-[3px]">
          {g.days.map((d) => (
            <div key={d.label} className={`flex h-[38px] flex-col items-center justify-center rounded-[5px] border text-[10.5px] font-bold ${d.lock ? "border-secondary bg-secondary text-secondary-foreground" : "border-border bg-card text-muted-foreground"}`}>
              {d.label}{d.lock && <span className="text-[9.5px] font-semibold">Lock</span>}
            </div>
          ))}
        </div>
      );
    case "minimum":
      return (
        <div className="grid gap-2">
          {g.rows.map((r) => (
            <div key={r.label} className="grid grid-cols-[52px_minmax(0,1fr)_96px] items-center gap-2 text-[11.5px]">
              <b>{r.label}</b>
              <div className="relative h-3 rounded-full bg-muted">
                <div className={`absolute inset-y-0 left-0 rounded-full ${r.ok ? "bg-primary" : "bg-amber-500"}`} style={{ width: `${r.pct}%` }} />
                <div className="absolute -inset-y-1 w-0.5 bg-foreground" style={{ left: `${g.markPct}%` }} aria-hidden />
              </div>
              <span className="text-muted-foreground">{r.text}</span>
            </div>
          ))}
        </div>
      );
    case "queue":
      return (
        <ol className="grid gap-[3px]">
          {g.rows.map((r) => (
            <li key={r.n} className={`flex items-center gap-2 rounded-[5px] px-2 py-1 text-[12px] ${r.win ? "bg-primary/10" : "bg-card"}`}>
              <span className={`inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full border bg-background px-1 text-[10.5px] font-bold ${r.win ? "border-primary text-primary" : "border-border"}`}>{r.n}</span>{r.text}
            </li>
          ))}
        </ol>
      );
    case "flow":
      return (
        <div className="flex flex-wrap items-center gap-1.5">
          {g.steps.map((st, i) => (
            <span key={st.label} className="inline-flex items-center gap-1.5">
              {i > 0 && <span className="text-muted-foreground" aria-hidden>→</span>}
              <span className={`rounded-[5px] border px-2 py-1 text-[11.5px] font-semibold ${st.done ? "border-primary/30 bg-primary/10 text-primary" : "border-border bg-card"}`}>{st.label}</span>
            </span>
          ))}
        </div>
      );
    case "calendar":
      return (
        <div>
          <div className="relative h-[26px] overflow-hidden rounded-md border border-border bg-card">
            {g.segments.map((sg) => <div key={sg.tone} className={`absolute inset-y-0 ${sg.tone === "playoffs" ? "bg-secondary" : "bg-secondary/15"}`} style={{ left: `${sg.left}%`, width: `${sg.width}%` }} />)}
            {g.pin != null && <div className="absolute inset-y-0 w-0.5 bg-destructive" style={{ left: `${g.pin}%` }} aria-hidden />}
          </div>
          <ul className="mt-2 grid gap-0.5 text-[11.5px]">
            {g.legend.map((l) => <li key={l.label} className="flex items-center gap-1.5"><i className={`inline-block h-2 w-2 rounded-[2px] ${LEGEND_DOT[l.tone]}`} aria-hidden /><b className="w-[84px] shrink-0">{l.day}</b><span className="text-muted-foreground">{l.label}</span></li>)}
          </ul>
        </div>
      );
    case "bracket":
      return (
        <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${g.rounds.length}, minmax(0, 1fr))` }}>
          {g.rounds.map((r) => (
            <div key={r.label} className="grid content-start gap-1">
              <div className="text-[10.5px] font-bold text-muted-foreground">{r.label}{r.day && <span className="block font-semibold">{r.day}</span>}</div>
              {r.lines.map((line) => <div key={line} className="rounded-[5px] border border-border px-1.5 py-1 text-[11px] leading-tight">{line}</div>)}
            </div>
          ))}
        </div>
      );
    case "board":
      return (
        <div>
          <div className={cap}>{g.label}</div>
          <div className="grid grid-cols-[repeat(13,minmax(0,1fr))] gap-0.5">
            {g.cells.map((c, i) => <div key={i} className={`flex h-5 items-center justify-center rounded-[3px] border text-[9px] font-bold ${c === "keeper" ? "border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-300/30 dark:bg-amber-300/15 dark:text-amber-300" : "border-border bg-card text-muted-foreground"}`}>{c === "keeper" ? "K" : i + 1}</div>)}
          </div>
          <div className="mt-1.5 text-[12px] text-muted-foreground">{g.line}</div>
        </div>
      );
  }
}
