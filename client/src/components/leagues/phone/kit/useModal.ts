/**
 * What every phone and desktop overlay (the phone menu, a bottom sheet, the desktop side panel) does while open. Its own
 * module, free of the kits' stylesheets, so the desktop kit uses it without loading the phone's CSS (PhoneKit.tsx
 * re-exports it, as before).
 */
import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/**
 * What every phone overlay (the menu, a bottom sheet) does while open: focus moves into it (give it tabIndex={-1}),
 * Tab stays inside it, Escape closes it, the page behind it does not scroll, and focus goes back where it was when it closes.
 */
export function useModal(open: boolean, ref: RefObject<HTMLElement | null>, onClose: () => void): void {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    const before = document.activeElement as HTMLElement | null;
    const html = document.documentElement;
    const overflow = html.style.overflow;
    html.style.overflow = "hidden";
    const el = ref.current;
    // The overlay itself takes focus (it is a named dialog), so a screen reader starts at its top and a tap leaves no
    // focus ring on its first button; Tab goes on to its first control.
    el?.focus({ preventScroll: true });
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); close.current(); return; }
      if (e.key !== "Tab" || !el) return;
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null);
      if (items.length === 0) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === el)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      html.style.overflow = overflow;
      before?.focus?.({ preventScroll: true });
    };
  }, [open, ref]);
}
