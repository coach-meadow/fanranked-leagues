/**
 * Share links for the networks FanRanked offers a button for. One home, so a network's link shape is not retyped
 * on every page that shares (articles, league invites).
 */

/** X's post composer, opened with the title and the link filled in. */
export function xShareUrl(title: string, url: string): string {
  return `https://twitter.com/intent/tweet?text=${encodeURIComponent(title)}&url=${encodeURIComponent(url)}`;
}

/** Facebook's share box. It takes only the link: the headline and picture come from the page's own share preview. */
export function facebookShareUrl(url: string): string {
  return `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`;
}
