/**
 * The reload onto a fresh build after a deploy: once it starts, the ErrorBoundary treats what the old
 * build throws on its way out (a lazy page Vite resolved to undefined, "Cannot read properties of undefined (reading
 * 'default')") as the reload, not a crash: the updating state, no error card, no report.
 */
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { CHUNK_RELOAD_KEY, chunkReloadUnderway, startChunkReload } from "./chunkReload";
// The boundary reaches the Supabase client (through queryClient), which reads import.meta.env at load; nothing here signs in.
mock.module("./supabase.ts", { namedExports: { supabase: { auth: { getSession: async () => ({ data: { session: null }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } } } });
const { ErrorBoundary } = await import("@/components/ErrorBoundary");

const lazyCrash = new TypeError("Cannot read properties of undefined (reading 'default')");

test("before a reload, a crash is a crash: the boundary may retry once, and never says it is updating", () => {
  assert.equal(CHUNK_RELOAD_KEY, "fr_chunk_reload");
  assert.equal(chunkReloadUnderway(), false);
  const state = ErrorBoundary.getDerivedStateFromError(lazyCrash);
  assert.equal(state.hasError, true);
  assert.equal(state.reloading, false);
});

test("once the reload starts, the old build's crash shows the updating state and is not reported", () => {
  let reloads = 0;
  startChunkReload(() => { reloads++; });
  assert.equal(reloads, 1);
  assert.equal(chunkReloadUnderway(), true);
  const state = ErrorBoundary.getDerivedStateFromError(lazyCrash);
  assert.deepEqual([state.hasError, state.reloading, state.recovering, state.staleBuild], [true, true, false, false]);

  let posted = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => { posted++; return new Response(null); }) as typeof fetch;
  try {
    const boundary = new ErrorBoundary({ children: null });
    boundary.componentDidCatch(lazyCrash, { componentStack: "\n    at Lazy" } as any);
    assert.equal(posted, 0, "no /api/client-errors report while the page reloads");
  } finally {
    globalThis.fetch = realFetch;
  }
});
