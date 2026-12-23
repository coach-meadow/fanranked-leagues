/**
 * The lazy-loading helper behind lazyParts.tsx, on its own so a page that needs one lazy part (the draft room
 * dispatcher) does not also pull in what lazyParts.tsx imports for the league page's prefetch list.
 */
import { lazy, Suspense, type ComponentType } from "react";

export type Size = "page" | "tab" | "panel" | "none";

/** Grey bars in the rough shape of a list, tall enough to hold the space. */
export function PartSkeleton({ size }: { size: Exclude<Size, "none"> }) {
  const rows = size === "panel" ? 4 : 8;
  const minH = size === "page" ? "min-h-screen" : size === "tab" ? "min-h-[70vh]" : "min-h-[200px]";
  return (
    <div className={`${minH} px-4 py-3`} aria-busy="true" aria-label="Loading">
      {size === "page" && <div className="mb-4 h-12 animate-pulse rounded-md bg-muted" />}
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="mb-3 h-9 animate-pulse rounded-md bg-muted/70" style={{ width: `${100 - ((i * 13) % 30)}%` }} />
      ))}
    </div>
  );
}

export type Preloadable = { preload: () => Promise<unknown> };

/** A named export of a module as a component that loads on first render. The mark lets a build drop the ones a page never
 *  uses, with everything beside them in their file. */
/*#__NO_SIDE_EFFECTS__*/
export function lazyPart<M, K extends keyof M>(load: () => Promise<M>, key: K, size: Size): M[K] & Preloadable {
  const Lazy = lazy(() => load().then((m) => ({ default: m[key] as unknown as ComponentType<any> })));
  const Part = (props: any) => <Suspense fallback={size === "none" ? null : <PartSkeleton size={size} />}><Lazy {...props} /></Suspense>;
  Part.displayName = `Lazy(${String(key)})`;
  (Part as any).preload = load;
  return Part as unknown as M[K] & Preloadable;
}
