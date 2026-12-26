/** The rows of an uploaded spreadsheet the site could not use, and why. */
import type { ValueSheetProblem } from "@shared/hosted/valueSheet";

export const RowsLeftOut = ({ rows }: { rows: readonly ValueSheetProblem[] }) => rows.length > 0 && (
  <div className="mt-3 max-h-72 overflow-y-auto rounded-lg border border-border bg-background" tabIndex={0} role="region" aria-label="Rows left out">
    <table className="w-full text-left text-sm">
      <thead><tr className="border-b border-border">{["Line", "Player", "Problem"].map((h) => <th key={h} className="px-3 py-2 font-semibold">{h}</th>)}</tr></thead>
      <tbody>{rows.map((p) => <tr key={p.line} className="border-b border-border align-top last:border-0"><td className="px-3 py-2">{p.line}</td><td className="whitespace-nowrap px-3 py-2">{p.player}</td><td className="px-3 py-2">{p.problem}</td></tr>)}</tbody>
    </table>
  </div>
);
