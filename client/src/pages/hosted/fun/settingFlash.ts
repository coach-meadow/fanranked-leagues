/**
 * Take someone to one setting: A setting's row is found by its help entry: every labelled
 * setting draws an InfoTipButton carrying data-setting, inside a row marked data-setting-row.
 */
import type { SettingsHelpKey } from "@shared/hosted/settingsHelp";

/** How long the outline stays, in ms. */
export const SETTING_FLASH_MS = 3600;
const FLASH = ["ring-2", "ring-primary", "bg-primary/10", "rounded-md"];

/** The row a setting draws in, inside `root`, or null when it is not on screen (a closed fold, another step). */
export function settingRow(root: ParentNode | null | undefined, key: SettingsHelpKey): HTMLElement | null {
  const tip = root?.querySelector<HTMLElement>(`[data-setting="${key}"]`);
  if (!tip) return null;
  return tip.closest<HTMLElement>("[data-setting-row]") ?? tip.closest<HTMLElement>("[data-setting-label]")?.parentElement ?? tip.parentElement;
}

/** Scroll to a setting and outline it. False when the setting is not on screen, so the caller can fall back. */
export function flashSetting(root: ParentNode | null | undefined, key: SettingsHelpKey): boolean {
  const row = settingRow(root, key);
  if (!row) return false;
  try { row.scrollIntoView({ block: "center", behavior: "smooth" }); } catch { /* an old browser without options */ }
  row.classList.add(...FLASH);
  window.setTimeout(() => row.classList.remove(...FLASH), SETTING_FLASH_MS);
  return true;
}
