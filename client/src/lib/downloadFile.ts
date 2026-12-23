/**
 * Browser downloads (WP4 4.4). One home for the "turn bytes into a saved file" trick (an object URL on a
 * click-and-forget anchor), and for downloading an authenticated API response as a file: a plain
 * `<a href="/api/...">` sends no bearer token and gets a 401, so anything behind isAuthenticated goes
 * through downloadAuthed, which fetches with the session's headers and saves the blob.
 */
import { apiRequest } from "@/lib/queryClient";

/** Save a Blob as `filename` through a temporary object URL. */
export function saveBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Revoke after the click has been handled; revoking at once loses the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** The filename a Content-Disposition header names, or null. Pure. */
export function filenameFromDisposition(header: string | null | undefined): string | null {
  if (!header) return null;
  const star = /filename\*=(?:UTF-8'')?([^;]+)/i.exec(header);
  if (star) { try { return decodeURIComponent(star[1].trim().replace(/^"|"$/g, "")); } catch { /* fall through */ } }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain ? plain[1].trim() : null;
}

/**
 * GET an API path with the session's auth headers and save the response as a file. The server's
 * Content-Disposition filename wins; `fallback` names the file when there is none. Throws on a non-2xx
 * answer (apiRequest's ApiError), so the caller can toast.
 */
export async function downloadAuthed(path: string, fallback: string): Promise<void> {
  const r = await apiRequest("GET", path);
  const blob = await r.blob();
  saveBlob(filenameFromDisposition(r.headers.get("content-disposition")) ?? fallback, blob);
}
