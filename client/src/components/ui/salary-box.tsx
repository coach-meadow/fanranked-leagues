/**
 * A player's salary beside his position: a navy box with white text, in place of the words
 * "Salary $20". Square at one digit, and it grows with the number. The word stays as the hover tip and the screen
 * reader's label, so the box never relies on its color alone. `bg-secondary` is the FanRanked navy.
 */
export function SalaryBox({ amount, className }: { amount: string; className?: string }) {
  return (
    <span
      title={`Salary ${amount}`}
      aria-label={`Salary ${amount}`}
      className={`inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-[3px] bg-secondary px-1 text-[10px] font-bold leading-none tabular-nums text-secondary-foreground ${className ?? ""}`}
    >
      {amount}
    </span>
  );
}
