/**
 * POSTs into a league that only read: a what-if sends its scenario in the body and saves
 * nothing. A sample league answers them as it answers a GET (server/hosted/sample.ts sampleGate), and the browser lets
 * them leave a sample league (client/src/lib/sampleMode.ts). The paths sit under /api/hosted/leagues/:id.
 */
export const READ_ONLY_POSTS: readonly string[] = ["/cap-books/what-if", "/front-office/what-if", "/front-office/keepers/what-if", "/front-office/dynasty/what-if"];

/** True for a URL of one of those POSTs ("/api/hosted/leagues/<id>/front-office/what-if", with or without a query). */
export function isReadOnlyPost(url: string): boolean {
  const m = /^\/api\/hosted\/leagues\/[^/?]+(\/[^?]*)(?:\?|$)/.exec(url);
  return !!m && READ_ONLY_POSTS.includes(m[1]);
}
