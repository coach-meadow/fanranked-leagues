import type { QueryClient, UseQueryOptions } from "@tanstack/react-query";

/**
 * Options every query hook in this folder accepts: everything `useQuery`
 * takes except `queryKey` (the hook owns it). Nothing is defaulted here, so
 * the client-wide defaults in `lib/queryClient.ts` (URL-as-key queryFn,
 * `staleTime: Infinity`, no focus refetch) apply exactly as they did when the
 * sites called `useQuery` directly. Sites that need the tolerant queryFn keep
 * passing `queryFn: getQueryFn({ on401: "returnNull" })` themselves.
 *
 * This module deliberately does NOT import `lib/queryClient.ts`: that pulls
 * in Supabase (reads `import.meta.env` at load), which the node:test render
 * harness (`client/src/test/render.tsx`) cannot provide.
 */
export type QueryHookOptions<TData> = Omit<
  UseQueryOptions<TData, Error, TData, readonly string[]>,
  "queryKey"
>;

export function withQueryFn<TData>(
  queryKey: readonly string[],
  options: QueryHookOptions<TData> | undefined,
): UseQueryOptions<TData, Error, TData, readonly string[]> {
  return { ...(options ?? {}), queryKey };
}

export type KeyPredicate = (queryKey: readonly unknown[]) => boolean;

/** `queryClient.invalidateQueries` with a key predicate (see *.keys.ts). */
export function invalidateWhere(queryClient: QueryClient, predicate: KeyPredicate) {
  return queryClient.invalidateQueries({ predicate: (q) => predicate(q.queryKey) });
}
