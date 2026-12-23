/**
 * The thin bar across the top of the window while a league screen is loading
 * (speed pass, Sep 26 2026), in place of "Loading." lines and spinners. It
 * counts reads that change what is on screen: a first load, a new day, week,
 * filter or page (the old content stays up meanwhile), and the refetch after a
 * write. Background polls (chat, live scores) do not light it.
 *
 * Fixed position, so it never moves the page. It waits 150ms before showing,
 * so a fast read never flashes it.
 */
import { useEffect, useState } from "react";
import { useIsFetching } from "@tanstack/react-query";

const KEYFRAMES = "@keyframes fr-top-progress{0%{transform:translateX(-100%)}100%{transform:translateX(250%)}}";

export function TopProgress() {
  const n = useIsFetching({
    predicate: (q) => String(q.queryKey[0] ?? "").startsWith("/api/hosted/") && (q.state.data === undefined || q.state.isInvalidated),
  });
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (n === 0) { setShown(false); return; }
    const t = setTimeout(() => setShown(true), 150);
    return () => clearTimeout(t);
  }, [n > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-[70] h-[2px] overflow-hidden" style={{ opacity: shown ? 1 : 0, transition: "opacity 200ms" }}>
      <style>{KEYFRAMES}</style>
      {shown && <div className="h-full w-2/5 bg-primary" style={{ animation: "fr-top-progress 1.1s ease-in-out infinite" }} />}
    </div>
  );
}
