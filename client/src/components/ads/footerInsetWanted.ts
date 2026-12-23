import { useEffect } from "react";

/**
 * Who asks RaptiveFooterInset to measure the sticky footer ad. Its own module, free of the ad and subscription code,
 * so the shared Sheet can ask without pulling those into every test that renders one.
 */
const BOTTOM_BAR_CLASS = "fr-has-bottom-bar";
const WANTED_CLASS = "fr-wants-footer-inset";
let wanted = 0;

/**
 * Turns the measuring on while the caller is mounted (and `on`), on every width: a dialog or a tray pinned to the
 * bottom that pads by --fr-ad-footer-h so it stands above the footer ad. Counted, so two open at once
 * share it.
 */
export function useFooterInsetWanted(on = true): void {
  useEffect(() => {
    if (!on || typeof document === "undefined") return;
    wanted += 1;
    document.body.classList.add(WANTED_CLASS);
    return () => {
      wanted -= 1;
      if (wanted === 0) document.body.classList.remove(WANTED_CLASS);
    };
  }, [on]);
}

/** Whether anything on the page needs the footer ad's height: the hosted league tab bar, or useFooterInsetWanted. */
export const footerInsetNeeded = (): boolean =>
  document.body.classList.contains(BOTTOM_BAR_CLASS) || document.body.classList.contains(WANTED_CLASS);
