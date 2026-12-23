/** A call to the site's own server, whose refusals are written for the person reading them. */
import { getAuthHeaders } from "@/lib/queryClient";

export class AskError extends Error {
  /** `answer`: everything the server said, for a refusal that comes with a list. */
  constructor(message: string, readonly answer: Record<string, unknown>) { super(message); }
}

/** Answers the reply, or throws the server's own words. A Blob goes as it is, anything else as JSON. */
export async function ask<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
  const type = body instanceof Blob ? "application/octet-stream" : "application/json";
  const r = await fetch(path, { method, headers: { ...(await getAuthHeaders()), "Content-Type": type }, body: body === undefined || body instanceof Blob ? body : JSON.stringify(body) })
    .catch(() => { throw new AskError("The site did not answer. Check your connection and try again.", {}); });
  const out = await r.json().catch(() => ({}));
  // A 500 is a fault nobody wrote words for.
  if (!r.ok) throw new AskError(typeof out.error === "string" && r.status !== 500 ? out.error : "Something went wrong. Try again.", out);
  return out as T;
}
