/**
 * A server error as a sentence (hardening plan 1.4). ApiError messages read
 * "409: {"error":"Bobby Witt Jr.'s game has started."}" and toasts used to
 * show that JSON. The body is JSON with `error` or `message`, sometimes plain
 * text, sometimes cut off with an ellipsis; this returns the sentence inside.
 */
export function errMsg(e: unknown): string {
  const raw = String((e as any)?.message ?? e ?? "").trim();
  const stripped = raw.replace(/^\d{3}: /, "");
  const body = stripped.replace(/…$/, "");
  if (body.startsWith("{")) {
    try {
      const j = JSON.parse(body);
      // A bare code in `error` ("view_only") with a sentence in `message`: the sentence reads better.
      const m = typeof j?.error === "string" && /^[a-z_]+$/.test(j.error) && typeof j?.message === "string" && j.message ? j.message : j?.error ?? j?.message;
      if (typeof m === "string" && m) return m;
    } catch { /* cut off or not JSON: fall through */ }
    const m2 = /"(?:error|message)"\s*:\s*"((?:[^"\\]|\\.)*)"?/.exec(body);
    if (m2 && m2[1]) return m2[1].replace(/\\"/g, "\"");
  }
  // A whole web page, such as Cloudflare's when the server is away.
  if (/^<(!doctype|html)/i.test(body)) return "Something went wrong. Try again in a minute.";
  return stripped || "Something went wrong.";
}

/** The HTTP status behind an error, when there is one. */
export function errStatus(e: unknown): number | null {
  const s = (e as any)?.status;
  if (typeof s === "number") return s;
  const m = /^(\d{3}): /.exec(String((e as any)?.message ?? ""));
  return m ? Number(m[1]) : null;
}

/** The machine code a server error carries in its JSON body (`{ error, code }`), when there is one. */
export function errCode(e: unknown): string | null {
  // ApiError keeps the whole body; its message is cut at 200 characters.
  const body = String((e as any)?.bodyText ?? (e as any)?.message ?? "").trim().replace(/^\d{3}: /, "");
  if (!body.startsWith("{")) return null;
  try {
    const j = JSON.parse(body);
    return typeof j?.code === "string" ? j.code : null;
  } catch {
    const m = /"code"\s*:\s*"([a-z_]+)"/.exec(body);
    return m ? m[1] : null;
  }
}
