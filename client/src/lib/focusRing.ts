/**
 * Keyboard focus ring for a control (hardening plan 5.4): visible only for keyboard users. It lives here, apart from
 * the league shell, so a page outside the leagues can use the shell's tabs without loading the shell.
 */
export const FOCUS = "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-background";
