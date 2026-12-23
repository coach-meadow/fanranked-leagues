/**
 * The open-join switch, one component for every league kind (WP10 10.6, Oct 3 2026): the fun formats' settings
 * form and the dynasty settings page both draw it. On, anyone with the invite link takes a seat; off, members
 * join only through a claim link the commissioner sends. The server (kinds.ts normalizeMembershipPatch) decides
 * which other membership keys a kind stores.
 */
export const OPEN_JOIN_HINT = "Open Join lets anyone with the invite link take a seat. Off, members join only through a claim link from the commissioner.";

export function OpenJoinToggle({ value, onChange, disabled = false }: { value: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <label className="flex h-10 items-center justify-between rounded-md border border-border px-3 text-sm">
      Open Join
      <input type="checkbox" checked={value} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="h-5 w-5 accent-[hsl(var(--primary))]" data-testid="toggle-open-join" />
    </label>
  );
}
