/**
 * Admin "view as user" mode — session-scoped impersonation for support.
 *
 * While active, every request carries X-Admin-View-As and the server answers
 * READS as the target user (their leagues, their Pro state, their gates) so
 * an admin can see exactly what that user sees. Writes are never impersonated
 * — they still act as the admin, and ownership checks make them no-ops on the
 * target's data. sessionStorage keeps it per-tab and gone on close.
 */

const KEY = "fr-admin-view-as";

export interface ViewAsTarget {
  id: string;
  email: string;
}

export function getViewAs(): ViewAsTarget | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ViewAsTarget;
    return parsed?.id ? parsed : null;
  } catch {
    return null;
  }
}

/** Activate view-as and hard-navigate so every query refetches as the target
 *  (react-query's cache from the admin session must not bleed through). */
export function enterViewAs(target: ViewAsTarget, destination: string): void {
  sessionStorage.setItem(KEY, JSON.stringify(target));
  window.location.assign(destination);
}

export function exitViewAs(): void {
  sessionStorage.removeItem(KEY);
  window.location.assign("/admin");
}

/** End view-as without navigating (sign-out: the mode belonged to the admin who left). */
export function clearViewAs(): void {
  try { sessionStorage.removeItem(KEY); } catch { /* storage blocked */ }
}
