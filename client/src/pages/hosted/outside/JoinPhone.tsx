/**
 * The invite page on a phone (spec block join): who invited you and the league, three tiles instead of pills (free or
 * the dues, seats left, lineups), what happens next, the league's rules as rows that are themselves the tap target (the
 * row opens the same explanation the info button opened), Who's In as a plain list of team names (the open team in
 * green, six, then All N Teams), one line about who hosts and runs it, and ONE sticky Sign In to Join with its one-line
 * promise under it. No site header, no site bar, no footer and no anchor ad on this page (the spec's Changes).
 * JoinLeague.tsx keeps every read, rule and press; this file only lays them out.
 */
import { useState, type ReactNode } from "react";
import { Link } from "wouter";
import { SETTINGS_HELP } from "@shared/hosted/settingsHelp";
import { BottomSheet, Kpis } from "@/components/leagues/phone/kit/PhoneKit";
import { InviteRuleGraphic } from "../fun/InviteRuleGraphic";
import { OutCard, OutsidePhone, Sh } from "./OutsidePhone";
import { whoShown, type JoinCta, type JoinRule, type JoinSeat } from "./joinRows";
import { useAdFreeWhile } from "@/hooks/use-ad-free-while";
import { SAMPLES_PATH } from "@/lib/siteSamples";
import { JoinCodeForm } from "../JoinCodeForm";

export function JoinPhone({ inviter, leagueName, subLine, grandPrize, tiles, note, seat, steps, discord, rules, funRules, taken, open, yoursId, countLine, total, teamList = null, hideWho = false, trust, sampleLink, cta, fine, elsewhere, dialog }: {
  inviter: string;
  leagueName: string;
  subLine: string;
  grandPrize: ReactNode;
  tiles: { value: string; label: string }[];
  note: { body: string; by: string } | null;
  /** The seat this link is for, the team picker or the team name box (JoinLeague's seat block), when there is one. */
  seat: { title: string; meta: string | null; body: ReactNode } | null;
  steps: { key: string; title: string; detail: string }[];
  discord: ReactNode;
  rules: JoinRule[];
  funRules: ReactNode;
  taken: JoinSeat[];
  open: JoinSeat[];
  yoursId: string | null;
  countLine: string;
  /** Every team in the league, for All N Teams. */
  total: number;
  /** A draft league's list of every team, drawn where Who's In was; null where the seat holds it. */
  teamList?: { title: string; meta: string; body: ReactNode } | null;
  /** The team list stands in for Who's In (in the seat or as `teamList`), so Who's In is not drawn. */
  hideWho?: boolean;
  trust: ReactNode;
  /** The sample league link at the end of the trust line (not for the site's own pool). */
  sampleLink: boolean;
  cta: JoinCta | null;
  fine: string | null;
  elsewhere: ReactNode;
  dialog: ReactNode;
}) {
  // No anchor ad over Sign In to Join, while this view is up (H0's hold; the spec's Changes).
  useAdFreeWhile(true);
  const [rule, setRule] = useState<JoinRule | null>(null);
  const [all, setAll] = useState(false);
  const who = whoShown(taken, open, yoursId, all);
  const help = rule?.help ? SETTINGS_HELP[rule.help]?.help ?? null : null;
  return (
    <OutsidePhone title="Invitation" back={{ href: "/leagues", label: "Back to leagues" }} testId="join-phone">
      <div className="pad" style={{ paddingTop: 14 }}>
        <div className="xs">{inviter} invited you to</div>
        <div style={{ font: "400 30px/1 var(--disp)", color: "var(--navyTx)", marginTop: 4 }} className="hpo-title">{leagueName}</div>
        <div className="xs" style={{ marginTop: 4 }}>{subLine}</div>
        {grandPrize}
      </div>
      {tiles.length > 0 && <Kpis n={tiles.length} items={tiles.map((t) => ({ value: t.value, label: t.label }))} />}
      {note && (
        <>
          <Sh title="Commissioner's Note" />
          <OutCard><div className="cb sm" style={{ color: "var(--tx)" }}>"{note.body}"<div className="xs" style={{ marginTop: 4 }}>{note.by}</div></div></OutCard>
        </>
      )}
      {seat && (
        <>
          <Sh title={seat.title} meta={seat.meta} />
          <OutCard><div className="cb"><div className="hpo-today" data-testid="join-seat">{seat.body}</div></div></OutCard>
        </>
      )}
      {steps.length > 0 && (
        <>
          <Sh title="What Happens Next" />
          <OutCard>{steps.map((st, i) => <div key={st.key} className="fl"><span><b>{i + 1}. {st.title}</b><span className="d">{st.detail}</span></span><span /></div>)}</OutCard>
        </>
      )}
      {discord && (
        <>
          <Sh title="League Discord" />
          <OutCard><div className="cb sm" style={{ color: "var(--tx)" }}>{discord}</div></OutCard>
        </>
      )}
      {rules.length > 0 && (
        <>
          <Sh title="The League" />
          <OutCard testId="join-rules">
            {rules.map((r) => {
              const opens = !!(r.more || r.graphic || r.help);
              return opens
                ? <button key={r.key} type="button" className="rr" style={{ minHeight: 44 }} onClick={() => setRule(r)} aria-label={`${r.label}: ${r.value}. More on ${r.label}`}><span>{r.label}</span><span>{r.value}</span></button>
                : <div key={r.key} className="rr" style={{ minHeight: 44, alignItems: "center" }}><span>{r.label}</span><span>{r.value}</span></div>;
            })}
          </OutCard>
        </>
      )}
      {funRules && <div className="hpo-today">{funRules}</div>}
      {teamList && (
        <>
          <Sh title={teamList.title} meta={teamList.meta} />
          <OutCard><div className="cb"><div className="hpo-today">{teamList.body}</div></div></OutCard>
        </>
      )}
      {!hideWho && <>
      <Sh title="Who's In" meta={countLine} />
      <OutCard testId="join-who">
        {who.taken.map((m) => (
          <div key={m.id} className="fl" style={{ minHeight: 44 }}><span><b>{m.name}</b>{m.isMine ? <span className="d">You</span> : m.isCommissioner ? <span className="d">Commissioner</span> : null}</span><span /></div>
        ))}
        {who.open.map((m) => (
          <div key={m.id} className="fl" style={{ minHeight: 44 }}><span><b style={{ color: "var(--ok)" }}>Open Team</b>{m.id === yoursId && <span className="d">Yours when you join</span>}</span><span /></div>
        ))}
        {who.hidden > 0 && <button type="button" className="td link" onClick={() => setAll(true)}>All {total} Teams</button>}
      </OutCard>
      </>}
      <div className="onl">{trust}{sampleLink && SAMPLES_PATH && <> <SampleLink href={SAMPLES_PATH} /></>}</div>
      <div style={{ height: 84 }} />
      {(cta || elsewhere) && (
        <div className="stickybar hpo-foot" data-testid="join-foot">
          {cta && <button type="button" className="btn full" onClick={cta.run} disabled={cta.off}>{cta.label}</button>}
          {cta && fine && <div className="xs" style={{ textAlign: "center", marginTop: 4 }}>{fine}</div>}
          {elsewhere}
        </div>
      )}
      <BottomSheet open={!!rule} title={rule?.label ?? ""} onClose={() => setRule(null)}>
        {rule && (
          <div className="cb" style={{ display: "grid", gap: 10, fontSize: 13.5 }} data-testid="join-rule-sheet">
            <div className="b">{rule.value}</div>
            {rule.graphic && <div className="hpo-today"><InviteRuleGraphic g={rule.graphic} /></div>}
            {rule.more && <p>{rule.more}</p>}
            {help && <p className="sm">{help}</p>}
          </div>
        )}
      </BottomSheet>
      {dialog}
    </OutsidePhone>
  );
}

/** The page while the invite loads, and when its link is not valid: the same bar, a quiet line under it. */
export function JoinPhoneState({ children }: { children?: ReactNode }) {
  useAdFreeWhile(true);
  return <OutsidePhone title="Invitation" back={{ href: "/leagues", label: "Back to leagues" }} testId="join-phone">{children}</OutsidePhone>;
}

/** A link that no longer works: the same words as today's page, the code form (today's, as it draws there), the way out. */
export function JoinInvalidPhone() {
  return (
    <JoinPhoneState>
      <div className="pad" style={{ paddingTop: 14 }}><div className="h2">That Link Is Not Valid</div><div className="sm" style={{ marginTop: 6 }}>Links stop working when the commissioner makes a new one. Ask them for a fresh link.</div></div>
      <div className="stack" style={{ marginTop: 12 }}><div className="card"><div className="cb"><div className="hpo-today"><JoinCodeForm testId="invalid-join" /></div></div></div></div>
      <div className="onl"><Link href="/leagues" className="link">Go to Leagues</Link></div>
    </JoinPhoneState>
  );
}

/** The sample league link at the end of the trust line. */
const SampleLink = ({ href }: { href: string }) => <Link href={href} className="link">See what a running league looks like.</Link>;
