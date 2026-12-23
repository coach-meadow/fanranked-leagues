/**
 * League Settings' page, in the setup wizard's frame.
 * The page is the wizard's frame (StepFrame.tsx): the step list on the left, the step in the middle over a footer
 * that stays in view, and the League Sheet on the right. The steps are the wizard's, then the commissioner's pages
 * (shared/hosted/settingsSteps.ts). Every setting is one row of its section's table, closed with the league's answer
 * in words and opened in place (settingsRows.tsx); a tool or a wide editor is one row that opens it. The sheet lists
 * every setting and what is not saved yet; a row of it goes to the setting. The open step and section live in the URL
 * (?group=rosters&section=slots; `group` names a step) so a reload or a shared link lands on the same place. Form
 * state lives in the parent, so moving between steps keeps unsaved edits and Save Settings in the footer saves them
 * all.
 *
 * The Ask box finds any setting by its name, its help text or a plain question; a pick opens the
 * setting's step and row and outlines it. Tools that act the moment a button is pressed carry an "Acts at Once" tag, so
 * they never read as fields Save Settings writes.
 *
 * The frame is the fixed Settings shell: the same panel, bar, rail, columns and
 * pinned footer as My Team, so nothing moves between the two pages or between steps. The Ask box sits in the bar beside
 * the My Team / League Settings switch.
 *
 * Commissioner Tools: with `hub`, a page above the steps, not numbered, lists every
 * tool and opens it: a section here, in place, or a League tab screen. Settings still opens on Basics. Round 2: an Inline row's tool opens under its own row on the hub, the same section the step draws (or
 * the League tab screen's piece the page hands over as `hubTool`); which one is open is held here, so it is still open
 * after a Go To and Back, and opening or closing one is never a history entry.
 *
 * Back and Forward: moving to another
 * step is a history entry of its own, and each entry the page shows keeps its spot on the page (settingsPlace.ts), so
 * Back to Commissioner Tools from a row it opened, or to any step, lands on that step where the commissioner left it.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { SettingsHelpKey } from "@shared/hosted/settingsHelp";
import type { AskModelAnswer } from "@shared/hosted/settingsAsk";
import { SETTINGS_HUB } from "@shared/hosted/pageLinks";
import { hubMatchesQuery, settingsPageOfGroup } from "@shared/hosted/settingsSteps";
import type { HubPage, HubRow } from "@shared/hosted/commishHub";
import { CommishHub, HubMark } from "./CommishHub";
import { InfoTip } from "./InfoTip";
import { RowTableScope, SettingsTable, type RowTableState } from "./settingsRows";
import { RowShell, RowTableFrame } from "./RowShell";
import { useSheetDocked } from "./StepFrame";
import { SettingsShell, ShellDots, ShellRail } from "./SettingsShell";
import { AskBox, type AskDraft, type AskMatch, type AskReply } from "./AskBox";
import { LEAGUE_ASK_SUGGESTIONS } from "./askSuggestions";
import { flashSetting } from "./settingFlash";
import { useShown } from "./KeepShown";
import { openFromHub } from "./commishReturn";
import { currentPlaceKey, groupInUrl, markEntry, pushPlace, rememberScroll, replacePlace, restoreScroll, savedScroll } from "./settingsPlace";
import { LeagueSheet, sheetBarLine, type SheetLast, type SheetWords } from "./setup/LeagueSheet";
import type { SheetView } from "./setup/setupRows";
import { ActsTag, PanelRowTitle, linkedGroup, sectionOf, settingsAskMatches, settingsAskReply, type LeagueScreenLinks, type OpenSetting, type SettingsGroupDef, type SettingsSectionDef } from "./SettingsGroups";

const GROUP_PARAM = "group";
const SECTION_PARAM = "section";

function readParam(k: string): string | null {
  try { return new URLSearchParams(window.location.search).get(k); } catch { return null; }
}


/**
 * What a section draws. `table`: its settings, one row each, under the section's name. `panel`: a tool or a wide
 * editor, one row named for the section that opens it in place; `above` is what it also draws open over the step's
 * tables (the Season Calendar, as in the wizard). `top`: the whole section drawn there, with no row.
 */
export interface SettingsPart {
  kind: "table" | "panel" | "top";
  title: string;
  /** Its buttons change the league the moment they are pressed; Save does not wait for them. */
  acts?: boolean;
  hint?: ReactNode;
  help?: SettingsHelpKey;
  right?: ReactNode;
  /** panel: the league's answer in words, and the row's action when it is not Open. */
  says?: string;
  action?: string;
  above?: ReactNode;
  body: ReactNode;
}

/** A row of the League Sheet, with where the page finds its setting. */
export interface SettingsSheetRowDef { key: string; label: string; value: string; keyRow: boolean; changed: boolean; help: SettingsHelpKey | null; section: string }
export interface SettingsSheetDef { title: string; headLine: string; sections: { step: string; label: string; rows: SettingsSheetRowDef[]; changed: number }[]; last: SheetLast | null; onUndo: () => void }

/** League Settings' sheet: changed means not saved yet, and the box lists every unsaved change with one way back. */
const SETTINGS_SHEET_WORDS: SheetWords = {
  changedView: (n) => `Changed (${n})`, legend: "Changed since the last save", changedSr: ", changed since the last save", nothingChanged: "Nothing is changed since the last save.",
  countTag: (n) => `${n} Changed`, noneTag: "All Saved", lastTitle: "Unsaved Changes", undo: "Undo All", alsoLead: null,
};
const sheetRowsOf = (g: SettingsSheetDef["sections"][number], view: SheetView) => g.rows.filter((r) => (view === "changed" ? r.changed : view === "all" ? true : r.keyRow || r.changed));
/** The sheet's answers by setting name, for the rows: a name two settings share with different answers is left out. */
function sheetWords(sheet: SettingsSheetDef): ReadonlyMap<string, string> {
  const words = new Map<string, string>();
  const twice = new Set<string>();
  for (const g of sheet.sections) for (const r of g.rows) {
    if (words.has(r.label) && words.get(r.label) !== r.value) twice.add(r.label);
    words.set(r.label, r.value);
  }
  for (const label of twice) words.delete(label);
  return words;
}
const NO_FLASH: ReadonlySet<string> = new Set();
/** How long a row someone was taken to stays outlined (the wizard's). */
const RING_MS = 4000;

const HUB = SETTINGS_HUB.key;
/** The step a link opens: the one its `group` names (a step, or a League Settings group from before the steps), unless
 *  its `section` sits on another; Commissioner Tools where the page has it and the link names it. */
function linkedStep(steps: SettingsGroupDef[], hub: boolean): string | null {
  const page = settingsPageOfGroup(readParam(GROUP_PARAM));
  if (page === HUB) return hub && !readParam(SECTION_PARAM) ? HUB : linkedGroup(steps, null, readParam(SECTION_PARAM));
  return linkedGroup(steps, page, readParam(SECTION_PARAM));
}

/** A setting to land on: its help entry, its row's label, the section that holds it. */
type Target = { section?: string | null; help?: SettingsHelpKey | null; label?: string | null };

const byAttr = (root: ParentNode, attr: string, value: string): HTMLElement | null => Array.from(root.querySelectorAll<HTMLElement>(`[${attr}]`)).find((el) => el.getAttribute(attr) === value) ?? null;

/**
 * What a section draws open: inside, the panel draws as it always has (its own rows are not rows of the page's table).
 * On a step's row it has the section's line and What Is; under a Commissioner Tools row (`bare`) the row above says what
 * the tool is, so the tool starts at its fields, as drawn. A section of settings draws its fields, saved by Save Settings.
 */
function PanelBody({ part, bare = false }: { part: SettingsPart; bare?: boolean }) {
  return (
    <RowTableScope value={null}>
      <PanelRowTitle title={part.title}>
        <div className="min-w-0 pb-2">
          {((part.hint && !bare) || part.right) && <div className="flex items-start justify-between gap-3 px-3.5 pb-1 text-[12.5px] text-muted-foreground"><span className="min-w-0">{bare ? null : part.hint}</span>{part.right}</div>}
          {part.help && !bare && <div className="px-3.5 pb-1 text-[12.5px] text-muted-foreground" data-setting-label="">What is {part.title}<InfoTip k={part.help} /></div>}
          {part.kind === "table" ? <div className="tool-fields">{part.body}</div> : part.body}
        </div>
      </PanelRowTitle>
    </RowTableScope>
  );
}

/** One tool or wide editor as a row: the section's name, the league's answer where there is one, and Open. */
function PanelRow({ id, part, table, tag }: { id: string; part: SettingsPart; table: RowTableState; /** Its table mixes tools with settings, so the row says it acts at once. */ tag: boolean }) {
  const name = `sec:${id}`;
  return (
    <RowShell id={`settings-sec-${id}`} label={part.acts && tag ? <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">{part.title}<ActsTag /></span> : part.title} value={part.says ?? ""} action={part.action ?? "Open"}
      open={table.open === name} onToggle={() => table.toggle(name)} ring={table.ring === name} attrs={{ "data-row-name": name, "data-settings-section": id }}>
      <PanelBody part={part} />
    </RowShell>
  );
}

type Block = { kind: "one"; key: string; part: SettingsPart } | { kind: "panels"; items: { key: string; part: SettingsPart }[] };

/** A step's sections as the tables it draws: a table per settings section, and each run of tools or editors as one table of rows. */
function stepBlocks(sections: readonly SettingsSectionDef[], part: (key: string) => SettingsPart | null): Block[] {
  const out: Block[] = [];
  for (const sec of sections) {
    const p = part(sec.key);
    if (!p) continue;
    const last = out[out.length - 1];
    if (p.kind === "top") continue;
    if (p.kind !== "panel") out.push({ kind: "one", key: sec.key, part: p });
    else if (last?.kind === "panels") last.items.push({ key: sec.key, part: p });
    else out.push({ kind: "panels", items: [{ key: sec.key, part: p }] });
  }
  return out;
}

/**
 * League Settings in the setup wizard's frame. `steps` are the page's steps with the sections each shows (the Ask
 * box searches them); `part` says what a section draws; `sheet` is the League Sheet's content; `status`, `onSave` and
 * `saveOff` are the footer's Save. Form state lives with the caller, so moving between steps keeps unsaved edits.
 */
export function SettingsFrame({ seg = null, hub = null, hubTool, steps, ruleBefore, compact, part, sheet, status, onSave, saveOff, under, askQuestion, draftChange, askAssistant, leagueScreens, focusOnMount }: {
  /** The My Team / League Settings switch, in the bar beside the Ask box; none where the page stands alone. */
  seg?: ReactNode;
  /** Commissioner Tools, the commissioner's page above the steps: its rows for this league (commishHub.ts). */
  hub?: HubPage | null;
  /** An Inline row's tool that is a League tab screen's piece (Review Trades, Process Claims, ...), drawn under its row. */
  hubTool?: (row: HubRow) => ReactNode;
  steps: SettingsGroupDef[];
  /** The index of the first commissioner page: a hairline sits above it in the step list. */
  ruleBefore?: number;
  compact: boolean;
  part: (sectionKey: string) => SettingsPart | null;
  sheet: SettingsSheetDef;
  /** The footer's line: unsaved changes, saved just now, or what stops a save. */
  status: ReactNode;
  onSave: () => void;
  saveOff: boolean;
  /** Under the step list (under the step on a phone): the last save and Get Help. */
  under?: ReactNode;
  /** Answers a question for the Ask box (the commissioner's League Settings); without it the box only finds settings. */
  askQuestion?: (question: string) => Promise<AskModelAnswer>;
  /** Drafts a change the commissioner asked for (with the settings the answer named), for the box to confirm. */
  draftChange?: (question: string, settings: SettingsHelpKey[]) => Promise<AskDraft>;
  /** Hands a question to the Commissioner Assistant (a note, a board post, the constitution): it opens and asks it. */
  askAssistant?: (question: string) => void;
  /** League tab screens an answer can take the commissioner to (Members, Waivers, Dues, the Cap Sheet). */
  leagueScreens?: LeagueScreenLinks;
  /** A setting to go to and outline once the page renders (after a confirmed change). */
  focusOnMount?: SettingsHelpKey | null;
}) {
  const docked = useSheetDocked();
  const root = useRef<HTMLElement>(null);
  // The steps as last drawn, for what runs after the render (a click, a link, the browser's Back).
  const stepsNow = useRef(steps);
  useEffect(() => { stepsNow.current = steps; });
  // The setting a confirmed change moved comes first, then the link, then the first step.
  const focusAt = focusOnMount ? sectionOf(steps, focusOnMount) : null;
  const [stepKey, setStepKey] = useState<string>(() => focusAt?.g ?? linkedStep(steps, !!hub) ?? steps[0]?.key ?? "");
  const hubOn = !!hub && stepKey === HUB;
  const hasHub = useRef(!!hub);
  useEffect(() => { hasHub.current = !!hub; });
  const idx = hubOn ? -1 : Math.max(0, steps.findIndex((s) => s.key === stepKey));
  const step = hubOn ? null : steps[idx];
  const [openRow, setOpenRow] = useState<string | null>(null);
  // The Commissioner Tools row whose tool is open under it: one at a time, kept while the commissioner is elsewhere.
  const [hubOpen, setHubOpen] = useState<string | null>(null);
  const [ring, setRing] = useState<string | null>(null);
  const [view, setView] = useState<SheetView>("key");
  const [sheetOpen, setSheetOpen] = useState(false);
  const ringTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(ringTimer.current), []);
  // The setting to land on once its step has drawn: a link's section, or the setting a confirmed change moved.
  const pending = useRef<Target | null>(focusAt ? { section: focusAt.s, help: focusOnMount } : readParam(SECTION_PARAM) ? { section: readParam(SECTION_PARAM) } : null);

  // Where the commissioner was (settingsPlace.ts). `placeAt` is the key of the entry the page shows; the window's scroll
  // is kept under it as they scroll, and put back when Back or Forward returns to it. Hidden behind another tab
  // (KeepShown), the page neither keeps nor moves anything.
  const shown = useShown();
  const shownNow = useRef(shown);
  useEffect(() => { shownNow.current = shown; });
  const stepNow = useRef(stepKey);
  useEffect(() => { stepNow.current = stepKey; });
  const placeAt = useRef<string | null>(null);
  const restoring = useRef<(() => void) | null>(null);
  const onScreen = () => !!root.current && root.current.getClientRects().length > 0;
  /** Keep the spot of the entry on screen; never while a restore runs, nor once the link names another entry. */
  const keepSpot = () => {
    const key = placeAt.current;
    if (key && !restoring.current && onScreen() && currentPlaceKey() === key) rememberScroll(key, window.scrollY);
  };
  /** Arrive on the entry on screen: mark it as the page's own, and put the window back where it was on it. False when
   *  the page never showed this entry (a link, a tab), which then opens as a link does. */
  const arrive = (): boolean => {
    restoring.current?.();
    if (!onScreen()) return false;
    placeAt.current = markEntry();
    const y = savedScroll(placeAt.current);
    if (y == null) return false;
    restoring.current = restoreScroll(y, () => { restoring.current = null; });
    return true;
  };
  // A history move (Back, Forward) asks for a step: drawn first, then arrived on.
  const [moved, setMoved] = useState(0);
  /** Show the step the link names, if it names one (a link elsewhere on the league page leaves the page as it is). */
  const followLink = (): boolean => {
    if (!groupInUrl()) return false;
    const next = linkedStep(stepsNow.current, hasHub.current) ?? stepsNow.current[0]?.key ?? "";
    if (next !== stepNow.current) { setOpenRow(null); setRing(null); setStepKey(next); }
    setMoved((n) => n + 1);
    return true;
  };
  useEffect(() => {
    let raf = 0;
    const onScroll = () => { if (!raf) raf = window.requestAnimationFrame(() => { raf = 0; keepSpot(); }); };
    // Hidden, the page waits: it follows the link when it shows again.
    const onPop = () => { if (shownNow.current) followLink(); };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("popstate", onPop);
    return () => { window.cancelAnimationFrame(raf); window.removeEventListener("scroll", onScroll); window.removeEventListener("popstate", onPop); restoring.current?.(); };
    // keepSpot and followLink read refs only.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // On arrival the link names the step on screen (a link with none opens Basics, as always), so Back to this entry
  // finds it. Back to an entry the page showed before puts the window where it was, rather than on the link's section.
  useEffect(() => {
    if (!groupInUrl()) replacePlace(stepNow.current, readParam(SECTION_PARAM));
    // A confirmed change lands on the setting it moved, wherever the window was.
    if (focusOnMount) placeAt.current = markEntry();
    else if (arrive()) pending.current = null;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Shown again (Back from a League tab screen, or its tab): the step the link names, else the link names this one.
  const wasShown = useRef(shown);
  useEffect(() => {
    if (shown === wasShown.current) return;
    wasShown.current = shown;
    if (!shown) return;
    if (!followLink()) { replacePlace(stepNow.current, null); arrive(); }
  }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Open the row a target names, bring it into view and outline it; a setting inside a tool opens the tool's row first. */
  const land = (t: Target) => {
    const host = root.current;
    if (!host) return;
    const section = t.section ?? (t.help ? sectionOf(stepsNow.current, t.help)?.s : null) ?? null;
    const row = (t.help ? byAttr(host, "data-row-help", t.help) : null) ?? (t.label ? byAttr(host, "data-row-label", t.label) : null) ?? (section ? byAttr(host, "data-row-name", `sec:${section}`) : null);
    const name = row?.getAttribute("data-row-name") ?? null;
    if (row && name) {
      setOpenRow(name); setRing(name);
      clearTimeout(ringTimer.current);
      ringTimer.current = setTimeout(() => setRing(null), RING_MS);
      try { row.scrollIntoView({ block: "center", behavior: "smooth" }); } catch { /* an old browser without options */ }
      // A setting inside the tool or editor the row opens is outlined there once it has drawn.
      if (t.help && name.startsWith("sec:")) window.setTimeout(() => flashSetting(host, t.help!), 300);
      return;
    }
    if (section) { try { document.getElementById(`settings-sec-${section}`)?.scrollIntoView({ block: "start", behavior: "smooth" }); } catch { /* no document */ } }
    if (t.help) window.setTimeout(() => flashSetting(host, t.help!), 220);
  };
  useEffect(() => {
    const t = pending.current;
    if (!t) return;
    pending.current = null;
    const id = window.setTimeout(() => land(t), 60);
    return () => window.clearTimeout(id);
    // Runs when a step has drawn; `land` reads the page as it is then.
  }, [stepKey]);
  useEffect(() => {
    if (!moved || !onScreen() || arrive()) return;
    // An entry the page never showed (a link the league page opened it with): its section, as a link lands.
    const section = readParam(SECTION_PARAM);
    if (!section) return;
    const id = window.setTimeout(() => land({ section }), 60);
    return () => window.clearTimeout(id);
  }, [moved]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Open a step, at its top or on one of its settings. Another step is a new history entry, so Back returns to this
   *  one where it was; a setting on the step on screen rewrites this entry, adding none. */
  const goTo = (key: string, t: Target | null = null) => {
    if (!(key === HUB ? hasHub.current : stepsNow.current.some((s) => s.key === key))) return;
    setSheetOpen(false);
    if (key === stepKey) { replacePlace(key, t?.section ?? null); if (t) window.setTimeout(() => land(t), 0); return; }
    keepSpot();
    restoring.current?.();
    placeAt.current = pushPlace(key, t?.section ?? null);
    pending.current = t;
    setOpenRow(null); setRing(null);
    setStepKey(key);
    // A new step opens at its top; the page moves only when the top of the page is above the window.
    if (!t && root.current && root.current.getBoundingClientRect().top < 0) { try { root.current.scrollIntoView({ block: "start" }); } catch { /* no document */ } }
  };
  const openSetting: OpenSetting = (g, s, help) => goTo(g, { section: s, help });
  // A Commissioner Tools row's Open: the section in place, as its settingsHref link opens it, or its League tab screen.
  // The spot on Commissioner Tools is kept first, so Back from the tool lands on the row that opened it.
  // The page it opens carries the commissioner bar and its way back to this row (commishReturn.ts).
  const openTool = (r: HubRow) => {
    keepSpot();
    openFromHub(r, () => {
      if (r.target.kind === "section") goTo(r.target.step, { section: r.target.section });
      else if (r.target.kind === "jump") leagueScreens?.jump?.(r.target.jump);
      else leagueScreens?.open(r.target.view);
    });
  };
  // An Inline row's tool: the section its step draws, or the screen's piece the page hands over.
  const hubToolOf = (r: HubRow): ReactNode => {
    if (r.target.kind !== "section") return hubTool?.(r) ?? null;
    const p = part(r.target.section);
    return p ? <PanelBody part={p} bare /> : null;
  };
  const hubMatch = (q: string): AskMatch[] => (hub && hubMatchesQuery(q) ? [{ id: HUB, label: SETTINGS_HUB.label, where: "League Settings", onPick: () => goTo(HUB) }] : []);
  const matches = (q: string) => [...hubMatch(q), ...settingsAskMatches(steps, q, openSetting)];
  const table: RowTableState = { open: openRow, ring, words: sheetWords(sheet), toggle: (name) => { setRing(null); setOpenRow((o) => (o === name ? null : name)); } };

  const askBox = askQuestion
    ? <AskBox compact={compact} placeholder="Ask anything about your league's settings" phonePlaceholder="Ask anything about your league's settings" matches={matches} ask={(q) => askQuestion(q).then((raw): AskReply => ({ ...settingsAskReply(steps, raw, openSetting, askAssistant ? () => askAssistant(q) : undefined, leagueScreens), ...(raw.wantsChange && draftChange ? { draft: () => draftChange(q, raw.settings) } : {}) }))} suggestions={LEAGUE_ASK_SUGGESTIONS} />
    : <AskBox compact={compact} placeholder="Find a setting, or type a question" phonePlaceholder="Find a setting" matches={matches} />;

  if (!step && !hubOn) return null;
  const title = step ? step.label : SETTINGS_HUB.label;
  // Commissioner Tools sits above Basics with a hairline under it, marked by a wrench, not a number.
  const hubItem = hub ? [{ key: HUB, label: SETTINGS_HUB.label, mark: <HubMark />, on: hubOn, onPick: () => goTo(HUB) }] : [];
  const rail = <ShellRail label="Settings Steps" items={[...hubItem, ...steps.map((s, i) => ({ key: s.key, label: s.label, mark: i + 1, on: i === idx, onPick: () => goTo(s.key), ruleBefore: (!!hub && i === 0) || (ruleBefore === i && i > 0) }))]} under={under ? <div className="shf-under">{under}</div> : undefined} />;
  const phoneSlot = (
    <>
      <div className="shf-pline"><span>{step ? <>Step {idx + 1} of {steps.length} · <b>{step.label}</b></> : <b>{SETTINGS_HUB.label}</b>}</span><ShellDots count={steps.length} index={idx} /></div>
      {askBox}
    </>
  );

  // Back from Basics goes up to Commissioner Tools; Next from it goes to Basics.
  const hubStep = { key: HUB, label: SETTINGS_HUB.label };
  const prev = hubOn ? null : idx > 0 ? steps[idx - 1] : hub ? hubStep : null;
  const next = hubOn ? steps[0] ?? null : idx < steps.length - 1 ? steps[idx + 1] : null;
  // The wizard's footer (W099), pinned in the same place on every step: the way back on the left, the save line, then
  // the jump to the next step and Save, which writes every step's edits at once. On a phone the line sits over one row.
  const footer = (
    <>
      <button type="button" className="shf-btn ghost" onClick={() => prev && goTo(prev.key)} disabled={!prev}>Back</button>
      <div className="msg">{status}</div>
      {(next || compact) && <button type="button" className="shf-btn out" onClick={() => next && goTo(next.key)} disabled={!next}>{compact || !next ? "Next" : `Next: ${next.label}`}</button>}
      <button type="button" className="shf-btn wide" onClick={onSave} disabled={saveOff}>Save Settings</button>
    </>
  );

  const blocks = step ? stepBlocks(step.sections ?? [], part) : [];
  const body = hubOn ? (
    <>
      <CommishHub page={hub!} open={hubOpen} onToggle={(r) => setHubOpen((o) => (o === r.key ? null : r.key))} onGo={openTool} tool={hubToolOf} />
      {compact && under && <div className="grid gap-2 text-[12px] text-muted-foreground">{under}</div>}
    </>
  ) : step && (
    <RowTableScope value={table}>
      <>
        {/* What a step draws open over its tables: the Season Calendar. A panel inside draws as it always has. */}
        {(step.sections ?? []).map((sec) => {
          const p = part(sec.key);
          const node = p?.kind === "top" ? p.body : p?.above;
          return node ? <section key={sec.key} id={p?.kind === "top" ? `settings-sec-${sec.key}` : undefined} data-settings-section={p?.kind === "top" ? sec.key : undefined} className="min-w-0 scroll-mt-36"><RowTableScope value={null}>{node}</RowTableScope></section> : null;
        })}
        {blocks.map((b, i) => {
          if (b.kind === "panels") {
            // A run of tools alone is the commissioner's tools, tagged once; among editors, each tool carries its own tag.
            const tools = b.items.every((it) => it.part.acts);
            const head = tools ? <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">Commissioner Tools<ActsTag /></span> : i === 0 ? `${title} Settings` : `More ${title} Settings`;
            return <RowTableFrame key={b.items[0].key} head={head}>{b.items.map((it) => <PanelRow key={it.key} id={it.key} part={it.part} table={table} tag={!tools} />)}</RowTableFrame>;
          }
          const p = b.part;
          // The section's own line (`hint`) is not drawn over its rows, as in the wizard; what sat beside it (a status, a
          // Reset) sits in the head. A tool's line still shows inside its open row (PanelRow).
          return (
            <section key={b.key} id={`settings-sec-${b.key}`} data-settings-section={b.key} className="scroll-mt-36">
              <SettingsTable head={<span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">{p.title}{p.help && <InfoTip k={p.help} />}{p.acts && <ActsTag />}{p.right}</span>}>{p.body}</SettingsTable>
            </section>
          );
        })}
        {compact && under && <div className="grid gap-2 text-[12px] text-muted-foreground">{under}</div>}
      </>
    </RowTableScope>
  );

  const rowOf = (stepK: string, rowKey: string) => sheet.sections.find((g) => g.step === stepK)?.rows.find((r) => r.key === rowKey) ?? null;
  const sheetEl = (
    <LeagueSheet look="shell" title={sheet.title} headLine={sheet.headLine} sections={sheet.sections} rowsFor={sheetRowsOf} view={view} onView={setView} step={stepKey} problems={[]} flash={NO_FLASH} last={sheet.last} onUndo={sheet.onUndo} docked={docked && !compact} words={SETTINGS_SHEET_WORDS}
      go={(k, rowKey) => { const r = rowKey ? rowOf(k, rowKey) : null; goTo(k, r ? { section: r.section, help: r.help, label: r.label } : null); }} />
  );
  const bar = sheetBarLine(sheet.headLine, sheet.sections, sheet.last, SETTINGS_SHEET_WORDS, false);
  return (
    <SettingsShell rootRef={root} compact={compact} docked={docked} seg={seg} slot={askBox} phoneSlot={phoneSlot} rail={rail} title={title} sub={step?.sub}
      footer={footer} sheet={sheetEl} sheetLabel="League Sheet" strip={{ title: sheet.title, text: bar.text, fresh: bar.fresh }} sheetOpen={sheetOpen} onSheetOpen={setSheetOpen} backTo={title}>
      {body}
    </SettingsShell>
  );
}
