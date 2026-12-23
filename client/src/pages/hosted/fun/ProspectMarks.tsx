/**
 * A Players list row's prospect and minors marks, desktop and phone, in one piece so the two lists cannot drift: the
 * orange P for FanRanked's prospect flag, and the purple M for a player in the minors without it.
 */
export function ProspectMarks({ p }: { p: { prospect?: boolean; inMinors?: boolean } }) {
  return (
    <>
      {p.prospect && <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-orange-500 text-[10px] font-bold leading-none text-white" title="Prospect" aria-label="Prospect">P</span>}
      {!p.prospect && p.inMinors && <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-purple-600 text-[10px] font-bold leading-none text-white" title="In the minors" aria-label="In the minors">M</span>}
    </>
  );
}
