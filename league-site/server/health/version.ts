/** Which version is running. script/league-site/buildServer.ts writes both in as it builds. */
export const SITE_VERSION = {
  number: process.env.SITE_VERSION || "0.0.0",
  // A Docker build has no git history, but Render says which commit it runs.
  commit: (process.env.SITE_COMMIT || process.env.RENDER_GIT_COMMIT || "").slice(0, 8) || null,
};
