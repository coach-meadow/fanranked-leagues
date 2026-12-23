/**
 * Describe Your League: a fold at the top of the setup wizard's Basics step. The commissioner types
 * how their league works, or pastes its rules from another site; Haiku 5.5 reads the answers out on the server and
 * applyDescribedSetup writes them into the wizard. Every filled answer is listed with its step, so they can check it
 * there, and nothing is created until they press Create League on Review as usual.
 */
import { useState } from "react";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { DESCRIBE_TEXT_MAX, type DescribedSetup } from "@shared/hosted/setupDescribe";
import { Fold, inputCls } from "../Sheet";
import { BigButton, SmallButton } from "../AppShell";
import { applyDescribedSetup } from "./describeApply";
import { DescribeResultList, type DescribeOutcome } from "./DescribeResultList";
import type { WizardState } from "./wizardState";

/** Open on a setup nobody has started; closed once there is a name or a second step was opened. */
const freshSetup = (s: WizardState) => !s.name.trim() && (s.seen?.length ?? 1) <= 1;

/** `bare`: the fields alone, in the phone kit's parts, for the Describe Your League sheet (Hosted Leagues on Phones, where
 *  Basics opens on one search-style row that opens this sheet). */
export function DescribeLeague({ s, onApply, compact, bare = false }: { s: WizardState; onApply: (next: WizardState) => void; compact: boolean; bare?: boolean }) {
  const [open, setOpen] = useState(() => freshSetup(s));
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DescribeOutcome | null>(null);
  const ready = text.trim().length >= 8 && !busy;
  const fill = async () => {
    setBusy(true); setError(null); setResult(null);
    try {
      const d: DescribedSetup = await (await apiRequest("POST", "/api/hosted/setup/describe", { text })).json();
      const out = applyDescribedSetup(s, d);
      onApply(out.state);
      setResult({ filled: out.filled, skipped: out.skipped, notDone: d.notDone });
    } catch (e) { setError(errMsg(e)); }
    finally { setBusy(false); }
  };
  const Button = compact ? BigButton : SmallButton;
  if (bare) {
    return (
      <div className="cb" style={{ display: "grid", gap: 10 }} data-testid="describe-sheet">
        <div className="sm">Tell us how your league works, or paste its rules from another site, and we fill in the answers for you to check.</div>
        <label style={{ display: "grid" }}>
          <span className="sr-only">Describe your league</span>
          <textarea value={text} onChange={(e) => setText(e.target.value.slice(0, DESCRIBE_TEXT_MAX))} rows={5}
            placeholder="12-team dynasty, head-to-head points, $100 FAAB, 6 teams make the playoffs"
            style={{ width: "100%", minHeight: 110, resize: "vertical", borderRadius: 10, border: 0, boxShadow: "inset 0 0 0 1px var(--line)", background: "var(--bg2)", padding: "10px 12px", font: "400 16px/1.35 var(--body)", color: "var(--tx)" }} />
        </label>
        <button type="button" className="btn full" onClick={fill} disabled={!ready}>{busy ? "Filling In" : "Fill In My Setup"}</button>
        <div className="xs">Nothing is created until you press Create League on Review.</div>
        {error && <div className="sm" style={{ color: "var(--bad)" }} role="alert">{error}</div>}
        {result && <div className="hpo-today"><DescribeResultList result={result} /></div>}
      </div>
    );
  }
  return (
    <div className="mb-5">
      <Fold title="Describe Your League" sub="Tell us how your league works, or paste its rules from another site, and we fill in the answers for you to check." open={open} onToggle={() => setOpen(!open)}>
        <div className="grid gap-2.5">
          <label className="grid gap-1">
            <span className="sr-only">Describe your league</span>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, DESCRIBE_TEXT_MAX))}
              rows={compact ? 4 : 3}
              placeholder="12-team dynasty, head-to-head points, $100 FAAB, 6 teams make the playoffs"
              className={`${inputCls} !h-auto min-h-[84px] resize-y py-2 leading-snug`}
            />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12px] text-muted-foreground">Nothing is created until you press Create League on Review.</span>
            <Button onClick={fill} disabled={!ready}>{busy ? "Filling In" : "Fill In My Setup"}</Button>
          </div>
          {error && <div className="text-[13px] text-destructive" role="alert">{error}</div>}
          {result && <DescribeResultList result={result} />}
        </div>
      </Fold>
    </div>
  );
}
