/**
 * The Salary Cap Setup Wizard's version stamp. The wizard (the synced-league cap module) stamps
 * `wizardVersion` on the config it saves. Hosted leagues no longer turn a cap on through it: their team salary cap
 * is a keeper rule, and an old settings.cap only validates the stamp's shape here.
 */

/** Bumped when the wizard gains a step a league must see before its cap can run. */
export const CAP_WIZARD_VERSION = 1;

export function validateWizardVersion(v: any): string | null {
  if (v == null) return null;
  return Number.isInteger(v) && v >= 1 && v <= 100 ? null : "cap.wizardVersion must be a whole number";
}
