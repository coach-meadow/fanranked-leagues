/**
 * One optimistic write (speed pass, Sep 26 2026), on TanStack's mutation hooks:
 * onMutate patches the cache, onError puts it back and toasts the server's
 * sentence, onSettled refetches the keys so the server has the last word.
 *
 * `scope` runs writes that share it one after another (a second lineup tap
 * applies at once and its request waits for the first). The refetch runs once
 * the last write in the scope lands, so a queued move never flickers back.
 */
import { useRef } from "react";
import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { errMsg } from "@/lib/errMsg";
import { patchQueries, restoreSnapshots, type KeyMatch, type Snapshot } from "./optimistic";

export interface OptimisticPatch { match: KeyMatch; patch: (old: any) => any }

export interface OptimisticAction<V, R> {
  run: (v: V) => Promise<R>;
  /** The cache changes this write implies. Empty means pending state only. */
  patches?: (v: V) => OptimisticPatch[];
  /** The refetch after the write, success or refusal. */
  settle: (qc: QueryClient, v: V) => Promise<unknown> | unknown;
  /** The toast title on a refusal ("Not moved"). */
  errorTitle: string | ((v: V) => string);
  onSuccess?: (r: R, v: V) => void;
  onError?: (e: unknown, v: V) => void;
  /** Serial queue name; writes in one scope go to the server in order. */
  scope?: string;
  /** Ignore a new write while one is in flight (buttons that submit once). */
  exclusive?: boolean;
}

export function useOptimisticAction<V = void, R = unknown>(a: OptimisticAction<V, R>) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const inFlight = useRef(0);
  const mutationKey = a.scope ? ["optimistic", a.scope] : undefined;
  const m = useMutation<R, unknown, V, { snaps: Snapshot[] }>({
    mutationKey,
    scope: a.scope ? { id: a.scope } : undefined,
    mutationFn: (v) => a.run(v),
    onMutate: async (v) => {
      const snaps: Snapshot[] = [];
      for (const p of a.patches?.(v) ?? []) snaps.push(await patchQueries(qc, p.match, p.patch));
      return { snaps };
    },
    onError: (e, v, ctx) => {
      if (ctx?.snaps.length) restoreSnapshots(qc, ctx.snaps);
      toast({ title: typeof a.errorTitle === "function" ? a.errorTitle(v) : a.errorTitle, description: errMsg(e), variant: "destructive" });
      a.onError?.(e, v);
    },
    onSuccess: (r, v) => a.onSuccess?.(r, v),
    onSettled: async (_r, _e, v) => {
      inFlight.current = Math.max(0, inFlight.current - 1);
      // Another write in the same queue still to land: its own settle refetches.
      if (mutationKey && qc.isMutating({ mutationKey }) > 1) return;
      await a.settle(qc, v);
    },
  });
  /** Fire the write. Returns false when an exclusive write is already in flight. */
  const fire = (v: V): boolean => {
    if (a.exclusive && inFlight.current > 0) return false;
    inFlight.current += 1;
    m.mutate(v);
    return true;
  };
  /** The same, awaited: true once the server accepts, false on a refusal (already rolled back and toasted). */
  const fireAsync = (v: V): Promise<boolean> => {
    if (a.exclusive && inFlight.current > 0) return Promise.resolve(false);
    inFlight.current += 1;
    return m.mutateAsync(v).then(() => true, () => false);
  };
  return { fire, fireAsync, pending: m.isPending, mutation: m };
}
