/**
 * A tab that stays on the page once opened, hidden while another tab shows. While hidden it draws nothing new: the last element it drew stays, so a refetch
 * on the tab showing does not draw the hidden one again. `useShown` says whether it is on screen.
 */
import { createContext, memo, useContext, useState, type ReactNode } from "react";

const Shown = createContext(true);

/** Whether the tab around this is on screen (true outside a KeepShown). */
export const useShown = (): boolean => useContext(Shown);

/** The page as last drawn while on: hidden, it is not drawn again (`on` false reads as no change). */
const Frozen = memo(function Frozen({ children }: { on: boolean; children: ReactNode }) {
  return <>{children}</>;
}, (_prev, next) => !next.on);

export function KeepShown({ on, keep = true, children }: { on: boolean; /** false: drawn only while on, as a plain tab is. */ keep?: boolean; children: ReactNode }) {
  const [opened, setOpened] = useState(on);
  if (on && !opened) setOpened(true);
  if (!keep) return on ? <>{children}</> : null;
  if (!opened && !on) return null;
  return (
    <Shown.Provider value={on}>
      {/* Shown, the box takes no part in the layout; hidden, nothing inside it draws. */}
      <div hidden={!on} style={on ? { display: "contents" } : undefined} data-kept-tab={on ? "shown" : "hidden"}><Frozen on={on}>{children}</Frozen></div>
    </Shown.Provider>
  );
}
