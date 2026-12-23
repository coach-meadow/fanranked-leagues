// server deps to bundle to reduce openat(2) syscalls
// which helps cold start times
export const BUNDLED_PACKAGES: readonly string[] = [
  // A direct dependency since the client switched to auth-js (Oct 2026); keep it bundled
  // inside supabase-js on the server as before instead of turning it into a runtime require.
  "@supabase/auth-js",
  "@supabase/supabase-js",
  "compression",
  "date-fns",
  "drizzle-orm",
  "drizzle-zod",
  "express",
  "helmet",
  "ml-matrix",
  "nanoid",
  "pg",
  "simple-statistics",
  "stripe",
  "zod",
];
