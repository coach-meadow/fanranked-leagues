/**
 * Escape a string for safe interpolation into HTML text or a double- or
 * single-quoted attribute. Escapes the five characters that matter
 * (& < > " '), so one helper covers every context the server and client
 * render user-supplied text into. Apply once; it is not idempotent on `&`.
 */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
