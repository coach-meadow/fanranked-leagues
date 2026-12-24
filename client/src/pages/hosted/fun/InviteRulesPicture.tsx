/**
 * The desktop invite page's rules on one card: the categories, the roster spots and the
 * season drawn, then every other rule as a name and its answer. What a rule means more fully sits behind its "i".
 */
import { inviteRulesPicture } from "@shared/hosted/inviteRulesPicture";
import type { InviteRuleRow, InviteRuleSection } from "@shared/hosted/inviteRules";
import { SETTINGS_HELP } from "@shared/hosted/settingsHelp";
import { Card, CardHead } from "./DesktopShell";
import { InviteRuleGraphic } from "./InviteRuleGraphic";
import { InfoPop } from "./leagueFrame";

/** The bar's own marks beside their dates, so a date is found on it wherever it falls. */
const LEGEND_MARK = { season: "h-2.5 w-2.5 rounded-sm bg-primary", deadline: "h-3 w-0.5 bg-foreground", playoffs: "h-2.5 w-2.5 rounded-sm bg-secondary dark:bg-[#6E87B5]" };
const SPOT = { hitter: "min-w-[25px] xl:min-w-[30px] bg-secondary text-secondary-foreground", pitcher: "min-w-[25px] xl:min-w-[30px] bg-primary text-primary-foreground", reserve: "bg-muted-foreground/20 text-foreground px-2.5" };

/** `drawn`: the card already shows the row's picture, so the tip leaves it out. */
function Tip({ row, drawn = false }: { row: InviteRuleRow; drawn?: boolean }) {
  const help = row.help ? SETTINGS_HELP[row.help].help : null;
  if (!row.more && !help && (drawn || !row.graphic)) return null;
  return <InfoPop label={`More on ${row.label}`}>{!drawn && row.graphic && <InviteRuleGraphic g={row.graphic} />}{row.more && <span>{row.more}</span>}{help && <span className="text-muted-foreground">{help}</span>}</InfoPop>;
}

export function InviteRulesPicture({ sections }: { sections: InviteRuleSection[] }) {
  const { categories, points, spots, season, rest } = inviteRulesPicture(sections);
  const title = (text: string, row: InviteRuleRow) => <div className="mb-3 flex items-center gap-2 font-semibold">{text}<Tip row={row} drawn /></div>;
  return (
    <Card>
      <CardHead title="League Rules" />
      <div className="text-[13px]" data-testid="invite-rules">
        <div className={(categories || points) && spots ? "grid lg:grid-cols-2" : ""}>
          {categories && (
            <div className="border-b border-border px-5 py-3.5 lg:border-r" data-rule={categories.row.key}>
              {title(categories.row.value, categories.row)}
              {categories.groups.map((g) => (
                <div key={g.label} className="mt-2.5">
                  <div className="text-[12px] text-muted-foreground">{g.label}</div>
                  <div className="mt-1 grid gap-1" style={{ gridTemplateColumns: `repeat(${Math.max(6, Math.min(9, g.cats.length))}, minmax(0, 1fr))` }}>{g.cats.map((c) => <span key={c.label} title={c.lower ? "Lower is better" : undefined} className="rounded-[5px] border border-border bg-muted/60 px-0.5 py-1.5 text-center text-[11px] font-semibold text-secondary dark:text-foreground [overflow-wrap:anywhere]">{c.label}</span>)}</div>
                </div>
              ))}
            </div>
          )}
          {points && (
            <div className="border-b border-border px-5 py-3.5 lg:border-r" data-rule={points.row.key}>
              {title(points.row.value, points.row)}
              {points.groups.map((g) => (
                <div key={g.label} className="mt-2.5">
                  <div className="text-[12px] text-muted-foreground">{g.label}</div>
                  <div className="mt-1 grid gap-1" style={{ gridTemplateColumns: `repeat(${Math.max(6, Math.min(9, g.stats.length))}, minmax(0, 1fr))` }}>{g.stats.map((c) => <span key={c.label} className="rounded-[5px] border border-border bg-muted/60 px-0.5 py-1 text-center text-[11px] text-muted-foreground"><b className="block font-semibold text-secondary dark:text-foreground">{c.label}</b><span className="tabular-nums">{c.points}</span></span>)}</div>
                </div>
              ))}
            </div>
          )}
          {spots && (
            <div className="border-b border-border px-5 py-3.5" data-rule={spots.row.key}>
              {title(`${spots.total} Roster Spots`, spots.row)}
              <div className="grid grid-cols-[70px_minmax(0,1fr)] items-start gap-x-2 gap-y-1.5">
                {spots.rows.map((r) => [<span key={r.label} className="py-1 text-[12px] text-muted-foreground">{r.label}</span>, <span key={`${r.label}s`} className="flex flex-wrap gap-1">{r.spots.map((s, i) => <span key={i} className={`whitespace-nowrap rounded px-1 py-1 text-center xl:px-1.5 text-[11px] font-semibold ${SPOT[r.tone]}`}>{s}</span>)}</span>])}
              </div>
            </div>
          )}
        </div>
        {season && (
          <div className="border-b border-border px-5 py-3.5" data-rule={season.row.key}>
            {title("Season", season.row)}
            <div className="relative pt-1.5" aria-hidden>
              <div className="relative h-4 overflow-hidden rounded bg-muted">{season.line.segments.map((s) => <i key={s.tone} className={`absolute inset-y-0 ${s.tone === "playoffs" ? "bg-secondary dark:bg-[#6E87B5]" : "bg-primary"}`} style={{ left: `${s.left}%`, width: `${s.width}%` }} />)}</div>
              {season.line.pin != null && <i className="absolute bottom-[-6px] top-0 w-0.5 bg-foreground" style={{ left: `${season.line.pin}%` }} />}
            </div>
            <div className="mt-3 flex justify-between gap-4">{season.line.legend.map((l, i) => <div key={l.label} className={i === season.line.legend.length - 1 ? "text-right" : ""}><b className="block font-semibold tabular-nums">{l.day}</b><span className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">{i < season.line.legend.length - 1 && <i aria-hidden className={LEGEND_MARK[l.tone]} />}{l.label}</span></div>)}</div>
          </div>
        )}
        <div className="grid lg:grid-cols-2 lg:[&>*:nth-child(odd)]:border-r lg:[&>*:nth-child(odd)]:border-r-border">
          {rest.map((r) => <div key={r.key} className="flex items-baseline justify-between gap-4 border-b border-border/70 px-5 py-2" data-rule={r.key}><span className="flex shrink-0 items-center gap-2 text-muted-foreground">{r.label}<Tip row={r} /></span><b className="text-right font-semibold [overflow-wrap:anywhere]">{r.value}</b></div>)}
        </div>
      </div>
    </Card>
  );
}
