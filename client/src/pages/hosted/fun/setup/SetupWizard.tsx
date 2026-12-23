/**
 * The league setup wizard's frame: a sticky step list on the left, the step in the middle over a sticky Back and Next, and the League Sheet
 * on the right (StepFrame.tsx, which League Settings draws in too). Nothing in the frame moves between steps. Every setting is a row of its step (setupRows.ts), opened in
 * place; the sheet lists every answer and says what the last change moved. On a phone the step list is a row of pips
 * and the sheet a bar over the tab bar that opens full screen. Most answers stay editable later on Settings; the
 * league type does not.
 */
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { trackLeagueWizardStep, trackLeagueCreated } from "@/lib/analytics";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/use-auth";
import { useSignInThen } from "@/hooks/use-sign-in-then";
import { useHostingStatus } from "@/hooks/use-can-host";
import { useIsMobile } from "@/hooks/use-mobile";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { TEAM_NAME_MAX, LEAGUE_NAME_MAX, NAME_MIN } from "@shared/hosted/names";
import { etToday } from "@shared/hosted/etTime";
import { defaultSeasonYear } from "@shared/hosted/calendar";
import type { LeagueTypeChoice } from "@shared/hosted/setup";
import { settingLabelFor, type SettingsHelpKey } from "@shared/hosted/settingsHelp";
import { SETTINGS_GROUPS, SETTINGS_SECTIONS } from "@shared/hosted/settingsCatalog";
import { rankSetupSettings, setupPlace, type SetupHit } from "@shared/hosted/setupIndex";
import type { AskModelAnswer } from "@shared/hosted/settingsAsk";
import { forgetLeagueCache } from "../forgetLeagueCache";
import { BigButton, SheetActions } from "../AppShell";
import { DeskButton } from "../DesktopShell";
import { Field, inputCls } from "../Sheet";
import { AskFirst } from "../AskFirst";
import { AskBox, type AskMatch, type AskReply } from "../AskBox";
import { SETUP_ASK_SUGGESTIONS } from "../askSuggestions";
import { flashSetting } from "../settingFlash";
import { StepPips, StepRail, type RailStep } from "../StepRail";
import { FootButton, StepFrame, useSheetDocked } from "../StepFrame";
import { siteHasAi } from "@/lib/sitePages";
import { DescribeLeague } from "./DescribeLeague";
import { useGrandPrizeScoring } from "@/lib/siteContest";
import { LeagueSheet, sheetBarLine } from "./LeagueSheet";
import { SetupStep, ReviewStep } from "./SetupStep";
import { setupRows, sheetSections, sheetRowsFor, sheetHeadLine, sheetTitle, lastChange, findRow, canResetStep, type LastChange, type RowContext, type RowStep, type SetupRow, type SheetView } from "./setupRows";
import {
  type WizardState, type StepKey, type SavedDraft, type OpenedDraft, type NameBoxes, stepLabel, initialState, loadDraft, saveState, clearState, resumeLine, stepsFor, settle, newerDraft, serverDraft, accountClearedAt,
  pickedTypeAsks, withPickedType, leagueTypeLabel, createBody, wizardProblems, wizardWarnings, shownProblems, untouchedNameBoxes, visitStep, reviewJump, withFanRankedStandard, stepStandard, stepStatus, canJump,
  problemStepsLine, otherProblemSteps, setupIsBlank, standardScoringShown,
  constitutionBody, WIZARD_CONSTITUTION_DEFAULT, type WizardConstitutionChoice,
} from "./wizardState";
import { fetchServerDraft, saveServerDraft, clearServerDraft, SERVER_SAVE_DELAY_MS, SERVER_FETCH_TIMEOUT_MS } from "./setupDraftSync";
import { WizardPhoneFrame, WizardStepLine } from "../../outside/WizardPhoneFrame";

// The phone kit's sheet and the phone pages' icons (Hosted Leagues on Phones, slice H6), loaded only when the wizard
// draws on the phone (an admin with the hosted phone switch on): the setup page's own code stays as it was, and the
// site's first load carries none of their file names.
const PhoneSheet = lazy(() => import("@/components/leagues/phone/kit/PhoneKit").then((m) => ({ default: m.BottomSheet })));
const PhoneIcon = lazy(() => import("../../outside/OutsidePhone").then((m) => ({ default: m.OutIcon })));

/**
 * The phone page's title bar, for an admin with the hosted phone switch on (Hosted Leagues on Phones, FunCreate): the
 * wizard names its step under the title (`onSub`), puts its menu button in the bar's right box (`right`: Start Over,
 * Back to Review, the Fantrax import) and opens the Fantrax door from that menu (`onFantrax`).
 */
export interface WizardPhoneBar { right: HTMLElement | null; onSub: (sub: string) => void; onFantrax?: () => void }

/** Said once to a signed-out commissioner (W091): under the step list on desktop, under the step on a phone. */
const SIGNED_OUT_NOTE = "You can set everything up now and sign in when you create the league.";
/** The sessionStorage mark that carries a Sign In to Create press across Google's round trip (useSignInThen). */
const CREATE_AFTER_SIGN_IN = "fr-wizard-create-after-sign-in";
/** How long the rows that just changed stay marked on the sheet, and how long a row someone was taken to stays outlined. */
const FLASH_MS = 4500;
const RING_MS = 4000;

function Head({ title, sub }: { title: string; sub: string }) {
  return <div><div className="font-display text-[30px] leading-none">{title}</div><div className="mt-1.5 text-[13px] text-muted-foreground">{sub}</div></div>;
}

/**
 * Continue a saved setup or start a blank one; `fromServer` when the account's copy, saved on another
 * device, is the newer. `pickedType` is a league type picked on the door card (W066): Start fresh opens a
 * new league of that type. A setup with no saved time is the page's own (W129), so it reads as in progress.
 */
function ResumeChoice({ draft, fromServer, compact, pickedType, onContinue, onFresh, phone = false }: { draft: SavedDraft; fromServer: boolean; compact: boolean; pickedType?: LeagueTypeChoice | null; onContinue: () => void; onFresh: () => void; /** The phone kit's parts (Hosted Leagues on Phones). */ phone?: boolean }) {
  const name = draft.state.name.trim() || "An unnamed league";
  const saved = draft.savedAt ? new Date(draft.savedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : null;
  const sub = `You have a league setup ${draft.savedAt === null ? "in progress" : fromServer ? "saved to your account from another device" : "saved in this browser"}. Continue it, or start ${pickedType ? `a new ${leagueTypeLabel(pickedType)} league` : "fresh"} with the standard settings.`;
  if (phone) {
    return (
      <div data-testid="wizard-resume">
        <div className="pad" style={{ paddingTop: 14 }}><div className="h2">Pick Up Where You Left Off?</div><div className="sm" style={{ marginTop: 6 }}>{sub}</div></div>
        <div className="stack" style={{ marginTop: 12 }}><div className="card"><div className="fl"><span><b>{name}</b><span className="d">{resumeLine(draft.state)}{saved ? ` Saved ${saved}${fromServer ? " on another device" : ""}.` : ""}</span></span><span /></div></div></div>
        <div className="pad" style={{ marginTop: 12, display: "grid", gridTemplateColumns: "1fr 1.4fr", gap: 8 }}><button type="button" className="btn out" onClick={onFresh}>Start Fresh</button><button type="button" className="btn" onClick={onContinue}>Continue This League</button></div>
        <div className="onl">Start fresh clears the saved setup. Nothing is created until you finish the last step.</div>
      </div>
    );
  }
  return (
    <div className={compact ? "px-4 pb-6 pt-2" : "px-8 pb-8 pt-7"}>
      <div className="grid max-w-[640px] gap-4">
        <Head title="Pick Up Where You Left Off?" sub={`You have a league setup ${draft.savedAt === null ? "in progress" : fromServer ? "saved to your account from another device" : "saved in this browser"}. Continue it, or start ${pickedType ? `a new ${leagueTypeLabel(pickedType)} league` : "fresh"} with the standard settings.`} />
        <div className="grid gap-1 rounded-md border border-border bg-background p-3.5">
          <div className="text-[16px] font-bold">{name}</div>
          <div className="text-[13px] text-muted-foreground">{resumeLine(draft.state)}{saved ? ` Saved ${saved}${fromServer ? " on another device" : ""}.` : ""}</div>
        </div>
        <div className={`flex flex-wrap gap-2 ${compact ? "" : "justify-between"}`}>
          {compact ? <BigButton variant="outline" onClick={onFresh}>Start Fresh</BigButton> : <DeskButton h={40} variant="ghost" onClick={onFresh}>Start Fresh</DeskButton>}
          {compact ? <BigButton onClick={onContinue}>Continue This League</BigButton> : <DeskButton h={40} onClick={onContinue}>Continue This League</DeskButton>}
        </div>
        <div className="text-[12px] text-muted-foreground">Start fresh clears the saved setup. Nothing is created until you finish the last step.</div>
      </div>
    </div>
  );
}

/**
 * `kept` is the setup this /leagues/new page is editing (W129, FunCreate's ref): set, the wizard opens on it with no
 * resume card and no account read. `startType` is a league type picked on the door card (W066), applied like a pick on
 * Basics once the wizard edits, or asked about first on the resume card when it would cost work (pickedTypeAsks).
 */
export function SetupWizard({ kept: keptRef, startType = null, askSlot = null, phoneBar }: { kept: MutableRefObject<WizardState | null>; startType?: LeagueTypeChoice | null; /** Where the desktop draws the Ask box: the middle of the card's top bar. */ askSlot?: HTMLElement | null; /** Hosted Leagues on Phones: set only for an admin with the switch on, below 768px. */ phoneBar?: WizardPhoneBar }) {
  const isMobile = useIsMobile();
  const phone = !!phoneBar;
  // The phone page's menu (Start Over asks first inside it) and its Describe Your League sheet.
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuAsk, setMenuAsk] = useState(false);
  const [describeOpen, setDescribeOpen] = useState(false);
  const docked = useSheetDocked();
  const { user, isLoading: authLoading } = useAuth();
  // The header asks the same check for every signed-in page, so this reads its cached answer.
  const { data: adminCheck } = useQuery<{ isAdmin: boolean }>({ queryKey: ["/api/admin/check"], enabled: !!user });
  const isAdmin = adminCheck?.isAdmin === true;
  const userId = user?.id ?? null;
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const seasonYear = defaultSeasonYear(etToday());
  // A saved setup is offered, not forced. Until the choice is made nothing is saved over it.
  // Oct 7 2026: signed in, the setup opened is the newer of this browser's copy and the account's, so the wizard waits
  // for both (never longer than SERVER_FETCH_TIMEOUT_MS, then this browser's) instead of flashing step one first.
  // `found` is undefined while waiting, null when nothing was saved (and for the page's kept setup, W129). Any saved
  // copy opens (W042); only one worth resuming (`ask`) shows the resume card first.
  // The kept setup is read once: useState's initializer runs on the first render only, so this is the ref at mount.
  const [opened] = useState<WizardState | null>(() => keptRef.current); // eslint-disable-line react-hooks/refs
  const [localDraft] = useState<SavedDraft | null>(() => loadDraft(seasonYear));
  // The page's own setup opens as it is (W129), unless a type picked on the door must be asked about first (W066).
  const [found, setFound] = useState<OpenedDraft | null | undefined>(() => (opened
    ? (pickedTypeAsks(opened, startType) ? { draft: { state: opened, savedAt: null }, fromServer: false, ask: true } : null)
    : (authLoading || user ? undefined : newerDraft(localDraft, null))));
  const [deciding, setDeciding] = useState(true);
  const [s, setS] = useState<WizardState>(() => opened ?? localDraft?.state ?? initialState(seasonYear));
  const [busy, setBusy] = useState(false);
  // Start over asks first, in place of the footer (W029).
  const [askingStartOver, setAskingStartOver] = useState(false);
  // Signed out once auth settles: this browser's copy, decided during render rather than in an effect.
  if (found === undefined && !authLoading && !userId) setFound(newerDraft(localDraft, null));
  useEffect(() => {
    if (found !== undefined || authLoading || !userId) return;
    let live = true;
    void fetchServerDraft().then((body) => {
      if (!live) return;
      const next = newerDraft(localDraft, serverDraft(body), accountClearedAt(body));
      if (localDraft && !next) clearState();   // this browser's copy predates a clear on another device (W126)
      setS(next?.draft.state ?? initialState(seasonYear));
      setFound(next);
    });
    return () => { live = false; };
  }, [found, authLoading, userId, localDraft, seasonYear]);
  useEffect(() => {
    const t = setTimeout(() => setFound((o) => (o === undefined ? newerDraft(localDraft, null) : o)), SERVER_FETCH_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [localDraft]);
  // Sign In to Create (CRE-2, Nov 1 2026): the create goes ahead by itself once the sign-in lands, on this page (an email
  // code) or after Google's round trip, which reloads the page on this setup from this browser's or the account's copy.
  const hosting = useHostingStatus();
  const afterSignIn = useSignInThen<true>(CREATE_AFTER_SIGN_IN, () => { void create(); }, found !== undefined && hosting !== undefined);
  // A copy the wizard would open without asking (W042) is asked about when the type picked on the door would cost work,
  // except right after Sign In to Create: that setup is the one being created.
  const resuming = afterSignIn.pending != null && !!user;
  if (resuming && deciding && found !== undefined) setDeciding(false);
  const asking = deciding && !!found && !resuming && (found.ask || pickedTypeAsks(found.draft.state, startType));
  const editing = found !== undefined && !asking;
  // The type picked on the door card (W066), applied once, on the first render that edits: after the resume card's
  // choice, or at once when there is none. Set during render, like `found` above, so the old type never paints; `from`
  // is the setup as it opened, so the autosave below saves the pick as a change, like a pick on Basics. After Continue
  // on a card that asked because of the pick, withPickedType leaves the setup as it is.
  const [typePick, setTypePick] = useState<{ from: WizardState } | null>(null);
  if (editing && !typePick) {
    setTypePick({ from: s });
    if (startType) setS(withPickedType(s, startType));
  }
  // Saved in this browser on every change and, signed in, to the account SERVER_SAVE_DELAY_MS after the last one.
  // Neither copy is written until the first change (W045): opening a setup is not a change, so its saved time stays
  // as it was, and a slow read that fell back to this browser's copy never overwrites a newer setup from another device
  // untouched. Signing in mid-wizard saves to the account from then on. A failed account save only warns.
  const pendingSave = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const openedOn = useRef<WizardState | null>(null);
  useEffect(() => {
    if (!editing) return;
    keptRef.current = s;
    openedOn.current ??= typePick?.from ?? s;
    if (s === openedOn.current) return;
    const savedAt = saveState(s);
    if (!userId) return;
    pendingSave.current = setTimeout(() => { void saveServerDraft(s, savedAt); }, SERVER_SAVE_DELAY_MS);
    return () => clearTimeout(pendingSave.current);
  }, [s, editing, userId, keptRef, typePick]);
  /** Forget the saved setup here and on the account (a created league, or Start fresh); the account keeps a clear marker (W126). */
  const forgetSaved = () => { clearTimeout(pendingSave.current); keptRef.current = null; clearState(); if (userId) void clearServerDraft(); };

  const steps = useMemo(() => stepsFor(s), [s.leagueType]); // eslint-disable-line react-hooks/exhaustive-deps
  const idx = Math.min(s.step, steps.length - 1);
  const step = steps[idx];
  // The phone page's title bar names the step on screen (none while the resume card asks).
  const onSub = phoneBar?.onSub;
  const subLabel = editing ? stepLabel(s, step) : "";
  useEffect(() => { onSub?.(subLabel); }, [onSub, subLabel]);

  // ── The rows, the sheet and Last Change ──
  const copiesReady = hosting?.copiesReady === true;
  // The Open: which of Standard's two scorings enters it, from the server (null when hidden).
  const open = useGrandPrizeScoring(s, standardScoringShown(s));
  const ctx: RowContext = useMemo(() => ({ copiesReady, open }), [copiesReady, open]);
  const rows = useMemo(() => setupRows(s, ctx), [s, ctx]);
  const sections = useMemo(() => sheetSections(s, ctx), [s, ctx]);
  const [view, setView] = useState<SheetView>("key");
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [ring, setRing] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [last, setLast] = useState<LastChange | null>(null);
  const [undo, setUndo] = useState<WizardState | null>(null);
  const [flash, setFlash] = useState<ReadonlySet<string>>(new Set());
  /** The row the last change came from: another change to the same row adds to it, so Undo takes back the whole edit. */
  const lastOwn = useRef<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const ringTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => { clearTimeout(flashTimer.current); clearTimeout(ringTimer.current); }, []);
  const forgetLast = () => { setLast(null); setUndo(null); setFlash(new Set()); lastOwn.current = null; };
  /**
   * One answer changed: the patch, then the knock-ons (settle), and the sheet says what was picked and everything that
   * moved with it. `own` names the row it came from; `what` says the change when no single row is it.
   */
  const act = (patch: Partial<WizardState>, own: string | null, what: string | null = null) => {
    const before = s;
    const after = settle(before, { ...before, ...patch });
    const base = own && lastOwn.current === own && undo ? undo : before;
    const change = lastChange(base, after, own, what, ctx);
    setS(after);
    if (!change) { if (base !== before) forgetLast(); return; }
    setLast(change); setUndo(base); lastOwn.current = own; setFlash(new Set(change.rows));
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(new Set()), FLASH_MS);
  };
  const rowAct = (patch: Partial<WizardState>, row: SetupRow) => act(patch, `${row.step}.${row.key}`);
  /** Undo, one level: the answers as they were before the last change. The step on screen and the names typed since stay. */
  const undoLast = () => { if (undo) setS({ ...undo, step: s.step, seen: s.seen, name: s.name, teamName: s.teamName }); forgetLast(); };

  // ── Problems and moving between steps ──
  // Problems where they happen: each step waits on its own; Create waits on all of them.
  // checkedAt: Create works the list out again at that moment, and the steps then show what it found.
  const [checkedAt, setCheckedAt] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- checkedAt only asks for a fresh read of the clock
  const problems = useMemo(() => wizardProblems(s, { copiesReady }), [s, copiesReady, checkedAt]);
  // Warnings never block: nothing in Next, Create or the step list reads them.
  const warnings = useMemo(() => wizardWarnings(s), [s]);
  // The Basics name boxes (W024): a name problem waits while its box has focus, and an empty league name until its box
  // was left once, so the red box never opens on a setup nobody has typed in yet. The problem itself stays filed.
  const [nameBoxes, setNameBoxes] = useState<NameBoxes>(untouchedNameBoxes);
  const onNameBox = (field: "name" | "teamName", focused: boolean) => setNameBoxes((u) => {
    if (focused) return { ...u, focused: field };
    const left = new Set(u.left);
    left.add(field);
    return { focused: u.focused === field ? null : u.focused, left };
  });
  /** The problems on show: the name problems wait as above, on the step, the step list and the sheet alike. */
  const shown = useMemo(() => shownProblems(problems, nameBoxes, s), [problems, nameBoxes, s]);
  // The step list (W044): a check only on a step that was seen and has no problem; a forward move waits on the step on screen.
  const statusOf = (k: StepKey) => stepStatus(k, { seen: s.seen, problems: shown });
  const reachable = (i: number) => canJump(steps, idx, i, problems);
  const root = useRef<HTMLDivElement>(null);
  /** A forward move the step on screen is not ready for: its problems show (a name box counts as left) and stay in view. */
  const showProblems = () => {
    setNameBoxes((u) => ({ focused: null, left: new Set([...u.left, "name", "teamName"]) }));
    window.setTimeout(() => document.getElementById("setup-problems")?.scrollIntoView({ block: "center", behavior: "smooth" }), 0);
  };
  /** Open a step; with a row, open it, bring it into view and outline it for a moment. */
  const goTo = (i: number, rowKey?: string) => {
    const j = Math.max(0, Math.min(steps.length - 1, i));
    if (!reachable(j)) { setSheetOpen(false); showProblems(); return; }
    const target = rowKey ? findRow(rows, steps[j], rowKey) : undefined;
    trackLeagueWizardStep(steps[j], j);
    setAskingStartOver(false);
    setSheetOpen(false);
    setS((prev) => visitStep(prev, j));
    setOpenRow(target && target.kind !== "card" ? target.key : null);
    setRing(target ? target.key : null);
    clearTimeout(ringTimer.current);
    if (target) ringTimer.current = setTimeout(() => setRing(null), RING_MS);
    window.setTimeout(() => {
      const el = target ? document.getElementById(`setup-row-${target.key}`) : null;
      if (el) el.scrollIntoView({ block: "center", behavior: "smooth" });
      // A new step opens at its top; the page moves only when the top of the wizard is above the window.
      else if (j !== idx && root.current && root.current.getBoundingClientRect().top < 0) root.current.scrollIntoView({ block: "start" });
    }, 0);
  };
  // A step the league type hides is never opened (W018): its index is -1, which would land on Basics.
  const goKey = (k: StepKey, rowKey?: string) => { const i = steps.indexOf(k); if (i >= 0) goTo(i, rowKey); };
  const toggleRow = (key: string) => { setRing(null); setOpenRow((k) => (k === key ? null : key)); };

  // ── The Ask box: a pick goes to the setting's step, opens its row and outlines it ──
  const goSetting = (k: StepKey, rowKey: string, help: SettingsHelpKey | null) => {
    goKey(k, rowKey);
    // A setting inside a row's editor (a keeper rule, an add limit) is outlined there once the editor has drawn.
    if (help) window.setTimeout(() => flashSetting(root.current, help), 300);
  };
  const setupMatch = (h: SetupHit, i: number): AskMatch => {
    if (h.kind === "after") {
      const sec = SETTINGS_SECTIONS[h.section];
      return { id: `after.${h.section}.${i}`, label: h.help ? settingLabelFor(h.help, s.period) : sec.label, where: `League Settings, ${SETTINGS_GROUPS[sec.group].label}, ${sec.label}`, note: "Set after the league is created." };
    }
    const row = findRow(rows, h.step, h.row);
    const label = h.help ? settingLabelFor(h.help, s.period) : row?.label ?? stepLabel(s, h.step);
    const where = `${stepLabel(s, h.step)} Step${row && row.label !== label ? `, ${row.label}` : ""}`;
    const canGo = reachable(steps.indexOf(h.step));
    return { id: `${h.step}.${h.row}.${h.help ?? ""}`, label, where, ...(row && row.help === h.help ? { value: row.value } : {}), ...(canGo ? { onPick: () => goSetting(h.step, h.row, h.help) } : { note: "Finish this step first to go there." }) };
  };
  const askMatches = (query: string): AskMatch[] => rankSetupSettings(query, steps).map(setupMatch);
  // The Ask box's answers, signed in or not: the question with the few answers given so far.
  const ai = siteHasAi();
  const askPlaceholder = ai ? "Ask anything about setting up your league" : "Find a setting", askPhonePlaceholder = ai ? "Ask anything about your league" : "Find a setting";
  const answerAsk = (question: string): Promise<AskReply> => apiRequest("POST", "/api/hosted/settings-ask", { question, setup: { leagueType: s.leagueType, scoringFormat: s.scoring.format, teamCount: s.teamCount } })
    .then((r) => r.json() as Promise<AskModelAnswer>)
    .then((raw) => {
      const places = [...raw.settings.map((help) => setupPlace({ help }, steps)), ...raw.sections.map((section) => setupPlace({ section }, steps))].filter((p): p is SetupHit => p != null);
      const list = places.map(setupMatch);
      return { text: raw.answer, primary: list[0], related: list.slice(1) };
    });
  // Without the AI the box still finds a setting by what is typed.
  const ask = ai ? answerAsk : undefined;
  const askBox = <AskBox compact={isMobile} placeholder={askPlaceholder} phonePlaceholder={askPhonePlaceholder} matches={askMatches} ask={ask} suggestions={SETUP_ASK_SUGGESTIONS[step] ?? []} suggestionsTitle="Common Questions on This Step" />;

  // Nothing to start over while the setup holds no answer to lose (W029): Start over is off, so it never clears an
  // account copy it has not shown (a slow read can open on a blank browser copy while the account holds a named one).
  const blank = useMemo(() => setupIsBlank(s), [s]);
  // Bumped by Start over to remount Basics' own pieces, so nothing typed into them carries over.
  const [freshKey, setFreshKey] = useState(0);
  /**
   * Start over (W029): both saved copies forgotten, and the blank setup is not written back, so the account keeps its
   * clear marker (W126). The name boxes count as untouched again, so the blank setup opens with no red box (W024).
   */
  const startOver = () => { forgetSaved(); const fresh = initialState(seasonYear); openedOn.current = fresh; setS(fresh); setNameBoxes(untouchedNameBoxes()); setFreshKey((k) => k + 1); setAskingStartOver(false); forgetLast(); setOpenRow(null); };

  // The Review's constitution: on by default, and not kept with the saved setup.
  const [constitution, setConstitution] = useState<WizardConstitutionChoice>(WIZARD_CONSTITUTION_DEFAULT);
  const create = async () => {
    if (!user) { afterSignIn.ask(true); return; }
    // The list above is worked out when an answer changes, so a draft start that passed while the
    // commissioner sat on Review is only caught by working it out again now.
    const now = wizardProblems(s, { copiesReady });
    if (now.length) { setCheckedAt(Date.now()); goKey(now[0].step); return; }
    setBusy(true);
    try {
      // One call (WP10 10.13): the draft, schedule and divisions ride inside the create request and land in the same
      // transaction, so a refused draft or schedule leaves no half-made league to clean up.
      const res = await apiRequest("POST", "/api/hosted/leagues", { ...createBody(s), ...constitutionBody(constitution) });
      const { league } = await res.json();
      forgetSaved();
      toast({ title: `${league.name} is set up`, description: "Share the invite link. Friends join free." });
      trackLeagueCreated({ leagueId: String(league.id), source: "wizard", leagueType: s.leagueType, scoring: s.scoring?.format, teamCount: s.teamCount });
      forgetLeagueCache(league);
      navigate(`/leagues/fun/${league.number ?? league.id}?tab=league`);
    } catch (e) {
      toast({ title: "Could not create the league", description: errMsg(e), variant: "destructive" });
      setBusy(false);
    }
  };

  const last_ = idx === steps.length - 1;
  const signedOut = !user;

  // The footer is built once from three plain values (W099), so phone and desktop offer the same actions under the
  // same names: the way back (Start Over on Basics), the main action, and one secondary jump. The jump slot holds
  // Basics' "Use FanRanked Standard" and, on a later step once Review was reached, "Back to Review" (W041).
  const back = idx > 0 ? { label: "Back", run: () => goTo(idx - 1), off: false } : { label: "Start Over", run: () => setAskingStartOver(true), off: blank };
  const main = last_ ? { label: signedOut ? "Sign In to Create" : "Create League", run: create, off: busy || problems.length > 0 }
    : { label: `Next: ${stepLabel(s, steps[idx + 1])}`, run: () => goTo(idx + 1), off: false };
  const jumpKind = reviewJump(steps, idx, s.seen ?? []);
  /** Use FanRanked Standard: every standard answer, then Review. */
  const useStandard = () => {
    if (!reachable(steps.length - 1)) { showProblems(); return; }
    const next = withFanRankedStandard(s);
    const change = lastChange(s, next, null, "Every step: Standard", ctx);
    if (change) { setLast(change); setUndo(s); lastOwn.current = null; setFlash(new Set(change.rows)); }
    const reviewAt = stepsFor(next).length - 1;
    trackLeagueWizardStep("review", reviewAt);
    setS(visitStep(next, reviewAt));
    setOpenRow(null);
  };
  const jump = jumpKind === "skip" ? { label: "Use Standard", run: useStandard } : jumpKind === "back" ? { label: "Back to Review", run: () => goTo(steps.length - 1) } : null;
  // Phone: back and main side by side at equal width on every step, the jump full width under them so the pair never
  // moves. Desktop: back on the left, the jump beside the main action on the right. Start over's question takes the
  // footer's place (W029): on a phone over a Cancel | Yes, start over pair, like the footer it replaces.
  const nav = askingStartOver ? (
    <AskFirst question="Clear every answer and start over? This can't be undone." yes="Yes, start over" onYes={startOver} onNo={() => setAskingStartOver(false)} Button={isMobile ? BigButton : FootButton} pair={isMobile} />
  ) : phone ? (
    // The phone page (the spec's one sticky footer): Basics' jump to the standard and Next; Back and Next after it.
    // Start Over and Back to Review are in the title bar's menu.
    <div className="foot2">
      {idx === 0 && jump ? <button type="button" className="btn out" onClick={jump.run}>Use Standard</button> : <button type="button" className="btn out" onClick={back.run} disabled={back.off}>{back.label}</button>}
      <button type="button" className="btn" onClick={main.run} disabled={main.off}>{main.label}</button>
    </div>
  ) : isMobile ? (
    <div className="grid gap-2">
      <SheetActions className=""><BigButton variant="outline" onClick={back.run} disabled={back.off}>{back.label}</BigButton><BigButton onClick={main.run} disabled={main.off}>{main.label}</BigButton></SheetActions>
      {jump && <BigButton variant="outline" onClick={jump.run}>{jump.label}</BigButton>}
    </div>
  ) : (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <FootButton variant="ghost" onClick={back.run} disabled={back.off}>{back.label}</FootButton>
      <div className="flex gap-2">{jump && <FootButton variant="outline" onClick={jump.run}>{jump.label}</FootButton>}<FootButton onClick={main.run} disabled={main.off}>{main.label}</FootButton></div>
    </div>
  );

  if (found === undefined) return <div className={isMobile ? "px-4 pb-6 pt-2" : "px-8 pb-8 pt-7"} aria-busy="true" />;
  if (asking && found) {
    const startFresh = () => { forgetSaved(); setS(initialState(seasonYear)); setDeciding(false); };
    return <ResumeChoice draft={found.draft} fromServer={found.fromServer} compact={isMobile} pickedType={startType} onContinue={() => setDeciding(false)} onFresh={startFresh} phone={phone} />;
  }

  // ── The step list (desktop) and the pips (phone) ──
  const railSteps: RailStep[] = steps.map((k) => ({ key: k, label: stepLabel(s, k), status: statusOf(k) }));
  const rail = (
    <StepRail label="Setup Steps" steps={railSteps} index={idx} onPick={goTo}>
      {signedOut && <div className="mt-4 text-[12px] text-muted-foreground">{SIGNED_OUT_NOTE}</div>}
    </StepRail>
  );
  // Phone (W131): a problem step's pip is hollow, not only red, and the other steps with problems are named in words,
  // each name a button to that step.
  const problemSteps = otherProblemSteps(steps, step, (k) => statusOf(k) === "problem");
  const phoneHead = (
    <div>
      <div className="flex items-center justify-between gap-3 text-[13px] text-muted-foreground"><span>Step {idx + 1} of {steps.length} · {stepLabel(s, step)}</span><StepPips steps={railSteps} index={idx} /></div>
      {/* Always in the page, empty while no other step has a problem, so a screen reader hears the line when it appears. */}
      <p role="status" className="text-[12px] text-destructive [&:not(:empty)]:mt-1.5">{problemSteps.length > 0 && problemStepsLine(problemSteps, s).map((part, i) => part.step
        ? <button key={i} type="button" aria-label={`Fix ${part.text}`} onClick={() => goKey(part.step!)} className="font-bold underline">{part.text}</button>
        : <span key={i}>{part.text}</span>)}</p>
      <div className="mt-2.5">{askBox}</div>
    </div>
  );

  // ── The step ──
  const section = sections.find((g) => g.step === step);
  const changed = new Set((section?.rows ?? []).filter((r) => r.changed).map((r) => r.key));
  const stepShown = shown.filter((p) => p.step === step);
  const resetStep = step !== "review" && canResetStep(s, step, ctx) ? () => act(stepStandard(s, step), null, `${stepLabel(s, step)}: back to Standard`) : undefined;
  const applyDescribed = (next: WizardState) => { const change = lastChange(s, next, null, "Describe Your League filled in your answers", ctx); if (change) { setLast(change); setUndo(s); lastOwn.current = null; setFlash(new Set(change.rows)); } setS(next); };
  const nameBad = stepShown.some((p) => p.field === "name");
  const teamNameBad = stepShown.some((p) => p.field === "teamName");
  const basicsTop = step === "basics" && phone ? (
    // The phone page's Basics (the spec's Step 1): the two names in fields with their limits inside.
    <div key={`basics-${freshKey}`}>
      <div className="sh"><span className="h3">League Name</span><span className="m2" /></div>
      <div className="pad" style={{ display: "grid", gap: 8 }}>
        <label className={`fin${nameBad ? " bad" : ""}`}><span className="sr-only">League Name</span><input value={s.name} maxLength={LEAGUE_NAME_MAX} onChange={(e) => { const name = e.target.value; setS((prev) => ({ ...prev, name })); }} onFocus={() => onNameBox("name", true)} onBlur={() => onNameBox("name", false)} placeholder="League name" autoFocus /><em>{s.name.length} of {LEAGUE_NAME_MAX}</em></label>
        {!s.forSomeoneElse && <label className={`fin${teamNameBad ? " bad" : ""}`}><span className="sr-only">Your Team Name</span><input value={s.teamName} maxLength={TEAM_NAME_MAX} onChange={(e) => { const teamName = e.target.value; setS((prev) => ({ ...prev, teamName })); }} onFocus={() => onNameBox("teamName", true)} onBlur={() => onNameBox("teamName", false)} placeholder="Your team name (optional)" /><em /></label>}
      </div>
    </div>
  ) : step === "basics" ? (
    <div key={`basics-${freshKey}`} className="grid gap-[18px]">
      {/* Describe Your League opens Basics: a description fills the answers, checked step by step. */}
      {ai && <DescribeLeague s={s} compact={isMobile} onApply={applyDescribed} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="League Name" hint={`At least ${NAME_MIN} characters. ${s.name.length}/${LEAGUE_NAME_MAX}`}><input value={s.name} maxLength={LEAGUE_NAME_MAX} onChange={(e) => { const name = e.target.value; setS((prev) => ({ ...prev, name })); }} onFocus={() => onNameBox("name", true)} onBlur={() => onNameBox("name", false)} placeholder="League name" className={inputCls} autoFocus /></Field>
        {!s.forSomeoneElse && <Field label="Your Team Name" hint="Optional. You can rename it any time."><input value={s.teamName} maxLength={TEAM_NAME_MAX} onChange={(e) => { const teamName = e.target.value; setS((prev) => ({ ...prev, teamName })); }} onFocus={() => onNameBox("teamName", true)} onBlur={() => onNameBox("teamName", false)} placeholder="Team name" className={inputCls} /></Field>}
      </div>
      {/* Set Up for Someone Else: a FanRanked admin makes the league with no team of their own. */}
      {(isAdmin || s.forSomeoneElse) && (
        <label className="flex items-start gap-2 text-[13px]">
          <input type="checkbox" checked={!!s.forSomeoneElse} onChange={(e) => { const on = e.target.checked; setS((prev) => ({ ...prev, forSomeoneElse: on ? true : undefined })); }} className="mt-0.5 h-4 w-4 accent-primary" />
          <span><span className="font-semibold">Set Up for Someone Else</span><span className="block text-[12px] text-muted-foreground">You take no team. When the league is ready, send its commissioner the hand-off link from Settings, Members.</span></span>
        </label>
      )}
    </div>
  ) : null;
  const body = step === "review"
    ? <ReviewStep s={s} go={goKey} problems={problems} warnings={warnings} ctx={ctx} look={phone ? "phone" : undefined} constitution={{ choice: constitution, onChange: setConstitution }} />
    : <SetupStep s={s} step={step as RowStep} rows={rows[step as RowStep] ?? []} changed={changed} openRow={openRow} onToggleRow={toggleRow} ringRow={ring} act={rowAct} change={(patch, what) => act(patch, null, what)} onReset={resetStep}
        problems={stepShown} warnings={warnings.filter((w) => w.step === step)} compact={isMobile} ctx={ctx} basicsTop={basicsTop} goBasics={() => goKey("basics")} go={goKey} look={phone ? "phone" : undefined} />;

  const sheet = <LeagueSheet title={sheetTitle(s)} headLine={sheetHeadLine(s)} sections={sections} rowsFor={sheetRowsFor} view={view} onView={setView} step={step} problems={shown} flash={flash} last={last} onUndo={undoLast} go={(k, row) => goKey(k as StepKey, row)} docked={docked} />;
  const bar = sheetBarLine(sheetHeadLine(s), sections, last);
  if (phone) {
    const closeMenu = () => { setMenuOpen(false); setMenuAsk(false); };
    const menuRow = (label: string, d: string | null, run: () => void, off = false) => (
      <button type="button" className="lrow" onClick={run} disabled={off} style={off ? { opacity: 0.5 } : undefined}><span><b>{label}</b>{d && <span className="d">{d}</span>}</span><span /></button>
    );
    const menu = (
      <Suspense fallback={null}><PhoneSheet open={menuOpen} title="Setup" onClose={closeMenu}>
        <div className="hpo-sheet" data-testid="wizard-menu">
          {menuAsk ? (
            <div className="cb">
              <div className="sm">Clear every answer and start over? This can't be undone.</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 12 }}><button type="button" className="btn out" onClick={() => setMenuAsk(false)}>Cancel</button><button type="button" className="btn" onClick={() => { startOver(); closeMenu(); }}>Yes, Start Over</button></div>
            </div>
          ) : (
            <>
              {jumpKind === "back" && menuRow("Back to Review", "Every choice in words, then Create League.", () => { closeMenu(); goTo(steps.length - 1); })}
              {menuRow("Start Over", blank ? "Nothing to clear yet." : "Clear every answer and start again.", () => setMenuAsk(true), blank)}
              {phoneBar?.onFantrax && menuRow("Bring a League From Fantrax", "Importing a league from Fantrax? Bring it over instead.", () => { closeMenu(); phoneBar.onFantrax?.(); })}
              {/* Set Up for Someone Else: a FanRanked admin makes the league with no team of their own. */}
              {(isAdmin || s.forSomeoneElse) && (
                <button type="button" className="lrow" role="switch" aria-checked={!!s.forSomeoneElse} onClick={() => setS((prev) => ({ ...prev, forSomeoneElse: prev.forSomeoneElse ? undefined : true }))} data-testid="wizard-someone-else">
                  <span><b>Set Up for Someone Else</b><span className="d">You take no team. When the league is ready, send its commissioner the hand-off link from Settings, Members.</span></span>
                  <span className={s.forSomeoneElse ? "tag g" : "tag"}>{s.forSomeoneElse ? "On" : "Off"}</span>
                </button>
              )}
            </>
          )}
        </div>
      </PhoneSheet></Suspense>
    );
    const head = (
      <div>
        <WizardStepLine index={idx} steps={railSteps} label={stepLabel(s, step)} />
        {/* Always in the page, empty while no other step has a problem, so a screen reader hears the line when it appears. */}
        <p role="status" className="pad" style={{ fontSize: 12, color: "var(--bad)" }}>{problemSteps.length > 0 && problemStepsLine(problemSteps, s).map((part, i) => part.step
          ? <button key={i} type="button" aria-label={`Fix ${part.text}`} onClick={() => goKey(part.step!)} style={{ fontWeight: 700, textDecoration: "underline" }}>{part.text}</button>
          : <span key={i}>{part.text}</span>)}</p>
        <div className="pad" style={{ marginTop: 10 }}>
          {step === "basics" && ai
            ? <button type="button" className="sel" style={{ minHeight: 44 }} onClick={() => setDescribeOpen(true)} data-testid="describe-row"><Suspense fallback={null}><PhoneIcon name="search" small /></Suspense><span style={{ fontWeight: 400, color: "var(--tx3)" }}>Describe your league or paste its rules</span></button>
            // Every other step: the same gray row opens today's Ask panel (full screen, on document.body).
            : <AskBox compact placeholder={askPlaceholder} phonePlaceholder={askPhonePlaceholder} matches={askMatches} ask={ask} suggestions={SETUP_ASK_SUGGESTIONS[step] ?? []} suggestionsTitle="Common Questions on This Step"
                phoneTrigger={(open, q) => <button type="button" className="sel" style={{ minHeight: 44 }} onClick={open} data-testid="ask-row"><Suspense fallback={null}><PhoneIcon name="search" small /></Suspense><span style={{ fontWeight: 400, color: q ? "var(--tx)" : "var(--tx3)" }}>{q || askPhonePlaceholder}</span></button>} />}
        </div>
      </div>
    );
    const line = bar.fresh ? bar : { text: `${sheetTitle(s)} · ${leagueTypeLabel(s.leagueType)} · ${s.teamCount} Teams`, fresh: false };
    return (
      <WizardPhoneFrame rootRef={root} head={head} footer={nav} sheet={sheet} sheetOpen={sheetOpen} onSheetOpen={setSheetOpen} line={line} backTo={stepLabel(s, step)}
        after={<>
          {afterSignIn.dialog}
          {phoneBar!.right ? createPortal(<button type="button" className="ib" aria-label="Setup menu" onClick={() => setMenuOpen(true)} data-testid="wizard-menu-button"><Suspense fallback={null}><PhoneIcon name="more" /></Suspense></button>, phoneBar!.right) : null}
          {menu}
          <Suspense fallback={null}><PhoneSheet open={ai && describeOpen} title="Describe Your League" onClose={() => setDescribeOpen(false)}>
            <DescribeLeague key={`describe-${freshKey}`} s={s} compact bare onApply={applyDescribed} />
          </PhoneSheet></Suspense>
        </>}>
        {body}
        {signedOut && <div className="onl">{SIGNED_OUT_NOTE}</div>}
      </WizardPhoneFrame>
    );
  }
  return (
    <StepFrame rootRef={root} docked={docked} head={isMobile ? phoneHead : rail} footer={nav} sheet={sheet} sheetOpen={sheetOpen} onSheetOpen={setSheetOpen} barTitle={sheetTitle(s)} bar={bar} backTo={stepLabel(s, step)}
      after={<>{afterSignIn.dialog}{!isMobile && askSlot ? createPortal(askBox, askSlot) : null}</>}>
      {body}{isMobile && signedOut && <div className="mt-4 text-[12px] text-muted-foreground">{SIGNED_OUT_NOTE}</div>}
    </StepFrame>
  );
}
