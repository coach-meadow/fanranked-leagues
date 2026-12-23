import { siteName } from "../../../../../../league-site/identity";
/** Describe Your League's result list: what was filled, by step, then what could not be. No network imports, so it renders in tests. */
import { filledStepName, type FilledAnswer } from "./describeApply";

export interface DescribeOutcome { filled: FilledAnswer[]; skipped: string[]; notDone: string[] }

/** What was filled, step by step, then what could not be. */
export function DescribeResultList({ result }: { result: DescribeOutcome }) {
  const { filled, skipped, notDone } = result;
  return (
    <div className="grid gap-2 rounded-md bg-card px-3 py-2.5 text-[13px]" role="status">
      {filled.length > 0
        ? <div className="font-semibold">Filled in {filled.length} {filled.length === 1 ? "answer" : "answers"}. Check each one on its step.</div>
        : <div className="font-semibold">Nothing in that matched a setup answer. Try the league type, the number of teams or the scoring.</div>}
      {filled.length > 0 && (
        <ul className="grid gap-0.5">
          {filled.map((a, i) => <li key={i}><span className="text-muted-foreground">{filledStepName(a)}:</span> <b className="font-semibold">{a.label}</b>, {a.value}</li>)}
        </ul>
      )}
      {skipped.length > 0 && <div className="text-muted-foreground">Left as they were: {skipped.join("; ")}.</div>}
      {notDone.length > 0 && <div className="text-muted-foreground">{siteName()} does not have: {notDone.join("; ")}.</div>}
    </div>
  );
}
