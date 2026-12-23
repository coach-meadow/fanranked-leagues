/**
 * Descriptions and rules for the fun formats. One source of truth, rendered
 * on the create page, the invite page, the Rules tab inside every league
 * (phone and desktop), and the public /leagues/rules page. Scoring numbers
 * come from the league's settings so the text never drifts from the engine.
 */
import type { ReactNode } from "react";
import { visibilityLine } from "@shared/hosted/visibility";
import { Link, useLocation, useParams } from "wouter";
import { useIsMobile } from "@/hooks/use-mobile";
import { useCanHost } from "@/hooks/use-can-host";
import { hostingCtaFor, OPEN_POOLS_HREF } from "@shared/hosted/hosting";
import { LeaguesMenu } from "@/lib/siteFrame";
import { SEO } from "@/lib/siteSeo";
import { Shell, TitleBar } from "./AppShell";
import { DeskPage, FantasyNav, Card } from "./DesktopShell";

import { rulesFor, KIND_NAME, FUN_KINDS, type FunKind, type RulesDoc } from "@shared/hosted/funRules";
import { rulesPageMeta, RULES_MODE } from "@shared/hosted/leaguesSeo";
import { KeyDatesList } from "./KeyDates";
import { PointsTable } from "./PointsTable";
import type { LeagueCalendar } from "@shared/hosted/calendar";
export { rulesFor, KIND_NAME, FUN_KINDS, isFunKind, DEFAULT_GAME } from "@shared/hosted/funRules";
export type { FunKind, RulesDoc } from "@shared/hosted/funRules";

// ── Rendering ───────────────────────────────────────────────────────────────

function Block({ title, children }: { title: string; children: ReactNode }) {
  return <div className="px-4 pb-1 pt-4"><div className="mb-1.5 text-[11px] font-bold text-muted-foreground">{title}</div>{children}</div>;
}

/**
 * Scoring as tables: Hitting and Pitching side by side (stacked on a phone), then
 * the round multipliers as four boxes with the rounds above 1x lit. Roto keeps its bullet lines.
 */
function ScoringBlock({ r, hidePoints = false }: { r: RulesDoc; hidePoints?: boolean }) {
  // A hidden table never drops the block to the bullet lines while there are multipliers to show (W114).
  if (!(r.pointTable && !hidePoints) && !r.multipliers) return <ul className="list-disc space-y-1 pl-5">{r.scoring.map((s, i) => <li key={i}>{s}</li>)}</ul>;
  return (
    <div className="space-y-3">
      {r.pointTable && !hidePoints && (
        <div className="grid gap-3 min-[520px]:grid-cols-2" data-testid="rules-points">
          <PointsTable title="Hitting" rows={r.pointTable.hitting} />
          <PointsTable title="Pitching" rows={r.pointTable.pitching} />
        </div>
      )}
      {(r.scoringNotes ?? []).length > 0 && <ul className="list-disc space-y-1 pl-5">{r.scoringNotes!.map((s, i) => <li key={i}>{s}</li>)}</ul>}
      {r.multipliers && (
        <div>
          <div className="mb-1.5 text-[11px] font-bold text-muted-foreground">Points Multiply by Round</div>
          <div className="grid grid-cols-4 overflow-hidden rounded-lg border border-border" data-testid="rules-multipliers">
            {r.multipliers.map((m, i) => (
              <div key={m.label} className={`px-1.5 py-2 text-center ${i ? "border-l border-border" : ""} ${m.x > 1 ? "bg-primary/10" : ""}`}>
                <div className={`font-display text-[22px] leading-none ${m.x > 1 ? "text-primary" : ""}`}>{m.x}x</div>
                <div className="mt-1 text-[11px] leading-tight text-muted-foreground">{m.label}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** The rules body, shared by every surface. */
export function RulesBody({ kind, game, mode, compact = false, calendar, seasonYear, visibility, hidePoints = false }: { kind: FunKind; game?: any; mode?: "season" | "postseason"; compact?: boolean; calendar?: LeagueCalendar | null; seasonYear?: number; /** A league's own rules tab: one line on how people join (League Visibility, Sep 28 2026). */ visibility?: string | null; /** The page already shows the points per stat (the create form): leave the Hitting and Pitching table out of Scoring (W114). */ hidePoints?: boolean }) {
  const r = rulesFor(kind, game, mode);
  return (
    <div className="pb-4 text-[13px] leading-relaxed">
      {seasonYear != null && <KeyDatesList calendar={calendar} seasonYear={seasonYear} mode={mode ?? "postseason"} compact />}
      <div className="px-4 pt-3 text-sm">{r.summary}</div>
      {visibility != null && visibility !== "sample" && <div className="px-4 pt-2 text-[13px] text-muted-foreground" data-testid="rules-visibility">{visibilityLine(visibility)}</div>}
      <Block title="How It Works"><ol className="list-decimal space-y-1 pl-5">{r.howItWorks.map((s, i) => <li key={i}>{s}</li>)}</ol></Block>
      <Block title="Scoring"><ScoringBlock r={r} hidePoints={hidePoints} /></Block>
      {!compact && <Block title="The Fine Print"><ul className="list-disc space-y-1 pl-5">{r.fineprint.filter(Boolean).map((s, i) => <li key={i}>{s}</li>)}</ul></Block>}
      {!compact && <Block title="How to Play It Well"><ul className="list-disc space-y-1 pl-5">{r.tips.map((s, i) => <li key={i}>{s}</li>)}</ul></Block>}
    </div>
  );
}

/** Short card copy for pickers. */
export function formatCard(kind: FunKind) {
  const r = rulesFor(kind, undefined);
  return { name: r.name, tagline: r.tagline };
}

/** /leagues/rules/:kind? — public, no sign-in. */
export default function RulesPage() {
  const { kind } = useParams<{ kind?: string }>();
  const [, navigate] = useLocation();
  const isMobile = useIsMobile();
  const kinds: FunKind[] = FUN_KINDS;
  const active = kinds.find((k) => k === kind) ?? kinds.find((k) => k === "long_ball") ?? kinds[0];
  // Same title/description the server injects for crawlers (shared/hosted/leaguesSeo.ts).
  // An unknown kind renders Long Ball for humans but must not be indexed as a duplicate.
  const meta = rulesPageMeta(kind ? active : null)!;
  // L-C1: "Start one" only for a format this viewer can create; a pool format points at the open pools
  // , which is where "join a public league" goes, so its line says it once.
  const canHost = useCanHost();
  const cta = hostingCtaFor(active, KIND_NAME[active], canHost(active));
  const startLine = (linkCls: string) => <>{cta.lead} <Link href={cta.href} className={linkCls}>{cta.linkLabel}</Link>{cta.href !== OPEN_POOLS_HREF && <> or <Link href={OPEN_POOLS_HREF} className={linkCls}>join a public league</Link></>}.</>;
  const seoTag = <SEO title={meta.title} description={meta.description} canonicalUrl={new URL(meta.canonicalUrl).pathname} robots={kind && kind !== active ? "noindex, follow" : undefined} />;
  if (isMobile) {
    return (
      <Shell>
        {seoTag}
        <TitleBar title="How the Leagues Work" />
        <LeaguesMenu />
        <div className="flex border-b border-border px-2">{kinds.map((k) => <Link key={k} href={`/leagues/rules/${k}`} className={`flex-1 border-b-[3px] pb-2 pt-[11px] text-center font-display text-[17px] leading-none ${k === active ? "border-primary text-foreground" : "border-transparent text-muted-foreground"}`}>{KIND_NAME[k]}</Link>)}</div>
        <RulesBody kind={active} mode={RULES_MODE[active]} />
        <div className="px-4 pb-6 text-xs text-muted-foreground">{startLine("text-primary underline")}</div>
      </Shell>
    );
  }
  return (
    <DeskPage>
      {seoTag}
      <LeaguesMenu />
      {/* Client links like the phone tabs and the cards below (ACQ-22): a tab change never reloads the page. */}
      <FantasyNav leagueName="How the Leagues Work" tabs={kinds.map((k) => ({ key: k, label: KIND_NAME[k] }))} active={active} onChange={(k) => navigate(`/leagues/rules/${k}`)} />
      <div className="mx-auto w-full max-w-[1240px] px-8 pb-12 pt-5">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {kinds.map((k) => { const r = rulesFor(k, undefined, RULES_MODE[k]); const on = k === active; return (
            <Link key={k} href={`/leagues/rules/${k}`}><div className={`h-full rounded-[9px] border-2 p-[18px] ${on ? "border-primary bg-primary/5" : "border-border bg-background"}`}><div className="font-display text-[26px] leading-none">{r.name}</div><div className="mt-2 text-[13px]">{r.tagline}</div></div></Link>
          ); })}
        </div>
        <Card className="mt-4"><div className="px-4 py-2"><RulesBody kind={active} mode={RULES_MODE[active]} /></div></Card>
        <div className="text-[13px] text-muted-foreground">{startLine("font-semibold text-primary")}</div>
      </div>
    </DeskPage>
  );
}
