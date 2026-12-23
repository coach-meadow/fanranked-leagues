/**
 * League Settings' pieces (usability plan piece 6): what a group and a section of the page are, the headings a panel
 * draws (SettingsSection, SubHead, ColumnHead), the Acts at Once tag, the advanced part of a section, and the search
 * the Ask box runs over the page's sections. This file stays light: the editors every league screen shares (RulesEditor, the season plan, the
 * scoring categories) import their headings from here.
 *
 * Headings: the step's name (StepHead, the frame's), a table's head line (the section's name), SettingsSection for a
 * panel's own heading, SubHead inside an editor. Setting labels are rows, so they never read as headings.
 */
import { createContext, useContext, type ReactNode } from "react";
import { SETTINGS_HELP, type SettingsHelpKey } from "@shared/hosted/settingsHelp";
import { rankSettings } from "@shared/hosted/settingsSearch";
import { InfoTipButton, InfoTipText, useInfoTip } from "./InfoTip";
import { FIELD_HINT } from "./settingsRows";
import type { AskMatch, AskReply } from "./AskBox";
import { ASSISTANT_HANDOFF, HELP_ELSEWHERE } from "@shared/hosted/settingsCatalog";
import type { AskModelAnswer } from "@shared/hosted/settingsAsk";
import type { LeagueScreen } from "./leagueScreens";
import type { HubJump } from "@shared/hosted/commishHub";

export type SettingsSectionDef = {
  key: string;
  label: string;
  /** Tools that act the moment their button is pressed, not on Save. */
  acts?: boolean;
  /** One of the Fantrax-level controls (the catalog's mark; League Settings shows them all). */
  advanced?: boolean;
  /** The help entries of the settings inside, so the search finds a setting by its name or its help text. */
  help?: readonly SettingsHelpKey[];
  /** Other words the search should match, such as the labels of settings without a help entry. */
  terms?: string;
};
export type SettingsGroupDef = { key: string; label: string; sub: string; sections?: SettingsSectionDef[] };

/**
 * Advanced settings (the Fantrax-level controls). League Settings shows them all since it draws one closed row per
 * setting, so no page scopes this now; a page that does can hide them behind its own switch.
 * `scoped` is true only inside such a page; elsewhere (sheets, the setup wizard, League Settings) nothing is hidden.
 */
const AdvancedCtx = createContext<{ on: boolean; set: (v: boolean) => void; scoped: boolean }>({ on: true, set: () => {}, scoped: false });
export const useAdvanced = () => useContext(AdvancedCtx);

/** The name of the row a tool or editor is open in (League Settings): its own heading of the same name is not drawn twice. */
const PanelRowCtx = createContext<string | null>(null);
export function PanelRowTitle({ title, children }: { title: string; children: ReactNode }) {
  return <PanelRowCtx.Provider value={title}>{children}</PanelRowCtx.Provider>;
}

/** One section inside a group: a Title Case heading and a line that says what the section does. */
export function SettingsSection({ title, hint, help, right, compact = false, acts = false }: { title: string; hint?: string; /** An InfoTip entry (shared/hosted/settingsHelp.ts) opened from a button beside the title. */ help?: SettingsHelpKey; right?: ReactNode; compact?: boolean; /** Tags the section as a tool that acts at once. */ acts?: boolean }) {
  const pad = compact ? "px-4" : "px-6";
  const tip = useInfoTip();
  const rowTitle = useContext(PanelRowCtx);
  // Open in a row of the same name (League Settings): the row is the heading, so only what the heading adds is drawn.
  if (rowTitle === title) return hint || right ? <div className="flex items-start justify-between gap-3 px-3.5 pb-1 text-[12.5px] text-muted-foreground"><span className="min-w-0">{hint}</span>{right}</div> : null;
  return (
    <div className={`border-t border-border ${pad} pb-1 pt-4`}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-display text-[18px] leading-none tracking-wide">{title}{help && <InfoTipButton k={help} open={tip.open} onToggle={tip.toggle} controls={tip.id} />}</span>
          {acts && <ActsTag />}
        </div>
        {right}
      </div>
      {hint && <div className="mt-1 text-[12px] text-muted-foreground">{hint}</div>}
      {help && tip.open && <InfoTipText k={help} id={tip.id} />}
    </div>
  );
}

/** "Acts at Once": the section's buttons change the league the moment they are pressed; Save does not wait for them. */
export function ActsTag() {
  return <span className="acts-tag rounded border border-amber-600/30 bg-amber-500/10 px-1.5 py-0.5 text-[10.5px] font-bold text-amber-800 dark:text-amber-300" title="These buttons change the league the moment you press them. Save Settings does not wait for them.">Acts at Once</span>;
}

/**
 * A sub-heading inside a section, the one in-step section head. Bigger and darker than a field label so the two never
 * look alike. `id` goes on the title, for a group that takes its name from the head (aria-labelledby).
 */
export function SubHead({ children, hint, help, right, className = "", id }: { children: ReactNode; hint?: string; help?: SettingsHelpKey; right?: ReactNode; className?: string; id?: string }) {
  const tip = useInfoTip();
  return (
    <div className={`mb-1.5 ${className}`}>
      <div className="flex items-center justify-between gap-3">
        <div id={id} className="text-[13px] font-semibold">{children}{help && <InfoTipButton k={help} open={tip.open} onToggle={tip.toggle} controls={tip.id} />}</div>
        {right}
      </div>
      {hint && <div className={FIELD_HINT}>{hint}</div>}
      {help && tip.open && <InfoTipText k={help} id={tip.id} />}
    </div>
  );
}

/** The head of a column of settings (Hitters, Pitchers, a stat list). It names a column; SubHead names a section. */
const COLUMN_HEAD = "border-b-2 border-foreground pb-1 font-display text-[20px] leading-none";
export function ColumnHead({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={className ? `${className} ${COLUMN_HEAD}` : COLUMN_HEAD}>{children}</div>;
}

/**
 * The advanced part of a section: shown where no page scopes advanced settings (League Settings), when a page that
 * does has them on, or when the league already
 * uses one of its settings (`inUse`), so a saved value never hides. Otherwise one line says how many
 * settings are hidden, with a button that turns the advanced settings on.
 */
export function AdvancedPart({ count, what, inUse = false, pad = "px-6", children }: { count: number; what: string; inUse?: boolean; pad?: string; children: ReactNode }) {
  const adv = useAdvanced();
  if (adv.on || inUse) return <>{children}</>;
  return (
    <div className={`flex items-center gap-3 border-t border-border/70 ${pad} py-2.5 text-[12px] text-muted-foreground`}>
      <span className="min-w-0">{count} advanced {count === 1 ? "setting" : "settings"} hidden: {what}.</span>
      <button type="button" onClick={() => adv.set(true)} className="ml-auto shrink-0 font-semibold text-primary">Show</button>
    </div>
  );
}

/**
 * The group a link opens: the one it names, unless the section it names now sits in another group, then that group.
 * So a link from before a section moved still lands on it (Import Past Seasons moved from Offseason to History Tools,
 * Oct 14 2026). A section in no group (one the league does not show) leaves the named group as it is.
 */
export function linkedGroup(groups: SettingsGroupDef[], group: string | null, section: string | null): string | null {
  const named = groups.find((g) => g.key === group) ?? null;
  if (section && !named?.sections?.some((s) => s.key === section)) {
    const holder = groups.find((g) => g.sections?.some((s) => s.key === section));
    if (holder) return holder.key;
  }
  return named?.key ?? null;
}

/** A search hit: the section, and the setting inside it that matched best (null when only the section's words did). */
type Hit = { group: SettingsGroupDef; section: SettingsSectionDef; help: SettingsHelpKey | null };

/** The page's sections ranked for a query by the shared settings search (shared/hosted/settingsSearch.ts). */
export function searchSettings(groups: SettingsGroupDef[], query: string, limit = 12): Hit[] {
  const flat = groups.flatMap((group) => (group.sections ?? []).map((section) => ({ group, section })));
  const ranked = rankSettings(flat.map(({ group, section }) => ({ key: section.key, label: section.label, groupLabel: group.label, help: section.help, terms: section.terms })), query, limit);
  return ranked.map((h) => ({ ...flat[h.index], help: h.help }));
}

/**
 * The Ask box's list for League Settings: the settings that match what is typed, best first. Each leads with the
 * setting inside its section that matched ("Pick Clock"), names where it lives ("Draft, Drafts, Acts at Once") and
 * opens that section with the setting outlined.
 */
export function settingsAskMatches(groups: SettingsGroupDef[], query: string, open: OpenSetting, limit = 8): AskMatch[] {
  return searchSettings(groups, query, limit).map((h) => settingMatch(h.group, h.section, h.help, open));
}

export type OpenSetting = (group: string, section: string, help: SettingsHelpKey | null) => void;

/**
 * The League tab screens a page can open (League Settings: openLeagueView): each one's title when this league has it
 * (leagueScreens LEAGUE_SCREENS), or null, and the way there. `jump` makes Commissioner Tools' other jumps (the Team
 * tab, the trade table For Other Teams); a page without it has no rows for them.
 */
export interface LeagueScreenLinks { title: (view: LeagueScreen) => string | null; open: (view: LeagueScreen) => void; jump?: (to: HubJump) => void }

/** One setting as the Ask box lists it: its name (or its section's), where it lives, and a pick that opens it. */
function settingMatch(group: SettingsGroupDef, section: SettingsSectionDef, help: SettingsHelpKey | null, open: OpenSetting): AskMatch {
  const setting = help ? SETTINGS_HELP[help].label : null;
  const named = setting && setting !== section.label ? setting : null;
  return {
    id: `${group.key}.${section.key}.${help ?? ""}`,
    label: named ?? section.label,
    where: [group.label, ...(named ? [section.label] : []), ...(section.acts ? ["Acts at Once"] : [])].join(", "),
    onPick: () => open(group.key, section.key, help),
  };
}

/**
 * An answer from the server, ready for the Ask box: each setting it names, found in the sections this league shows
 * (a pick opens it), or on the other league page HELP_ELSEWHERE names. A setting on a League tab screen this league
 * has (Members, Waivers, Dues, the Cap Sheet) gets Go to that screen when the page passes `screens`; otherwise it is
 * named with no pick. Settings this league does not show are left out rather than pointed at a page that will not
 * have them.
 *
 * A question handed to the Commissioner Assistant (a note, a board post, the constitution) gets Ask the Commissioner
 * Assistant on its button when the page passes `askAssistant`: the pick opens the Assistant and asks it the question.
 */
export function settingsAskReply(groups: SettingsGroupDef[], raw: AskModelAnswer, open: OpenSetting, askAssistant?: () => void, screens?: LeagueScreenLinks): AskReply {
  const found = (help: SettingsHelpKey | null, sectionKey: string | null): AskMatch | null => {
    for (const g of groups) for (const s of g.sections ?? []) {
      if (help ? s.help?.includes(help) : s.key === sectionKey) return settingMatch(g, s, help, open);
    }
    const away = help ? HELP_ELSEWHERE[help] : undefined;
    if (!help || away?.page !== "league") return null;
    const match: AskMatch = { id: `away.${help}`, label: SETTINGS_HELP[help].label, where: away.where };
    const view = away.view;
    const title = view && screens ? screens.title(view) : null;
    return view && title ? { ...match, action: `Go to ${title}`, onPick: () => screens!.open(view) } : match;
  };
  const list = [...raw.settings.map((h) => found(h, null)), ...raw.sections.map((k) => found(null, k))].filter((m): m is AskMatch => m != null);
  // The league's current value goes on the setting the answer is about, when it is the first one named.
  const value = raw.settings[0] ? raw.values?.[raw.settings[0]] : undefined;
  let primary = list[0] && value && list[0].id.endsWith(`.${raw.settings[0]}`) ? { ...list[0], value } : list[0];
  const go = primary?.onPick;
  if (askAssistant && go && raw.settings[0] === ASSISTANT_HANDOFF) primary = { ...primary, action: "Ask the Commissioner Assistant", onPick: () => { go(); askAssistant(); } };
  return { text: raw.answer, primary, related: list.slice(1) };
}

/** Where a help key's setting is on this league's page: its group and section, or null. */
export function sectionOf(groups: SettingsGroupDef[], help: SettingsHelpKey): { g: string; s: string } | null {
  for (const g of groups) for (const s of g.sections ?? []) if (s.help?.includes(help)) return { g: g.key, s: s.key };
  return null;
}
