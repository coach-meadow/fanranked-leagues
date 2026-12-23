/**
 * Sign-in on a host's own server (compose.yaml): Supabase's sign-in server runs beside the site, on a network only the
 * two share, and the site passes calls on to it at /auth/v1, where a Supabase project answers them. AUTH_URL is where it
 * is; a site that uses a Supabase project has none.
 */
import type { RequestHandler } from "express";
import { request } from "http";
import { reportError } from "../../../server/lib/logger";

/** Sign-in runs beside the site, not at supabase.com. */
export const runsSignIn = (): boolean => Boolean(process.env.AUTH_URL);

/**
 * All a browser asks for. An account is made by the site itself, which checks the invite first, and so is a new password.
 * Reading /user only: a changed email would be taken unconfirmed, and an admin is known by theirs.
 */
const FOR_ANYONE = new Set(["POST /token", "GET /user", "POST /logout"]);
const isThisServer = (address: string | undefined) => /^(?:::ffff:)?127\.|^::1$/.test(address ?? "");

/** Pure: whether this call ("GET /user") from this address may go on to the sign-in server. */
export const mayPass = (call: string, from: string | undefined): boolean => FOR_ANYONE.has(call) || isThisServer(from);

/** Mounted at /auth/v1, before anything reads the body. */
export const passSignIn = (authUrl: string): RequestHandler => (req, res) => {
  if (!mayPass(`${req.method} ${req.path}`, req.socket.remoteAddress)) return void res.status(404).json({ msg: "Not found" });
  const { host: _host, connection: _connection, ...headers } = req.headers;
  // It counts sign-in tries by this address (GOTRUE_RATE_LIMIT_HEADER), so a visitor's own copy of it is replaced.
  const onward = request(new URL(req.url, authUrl), { method: req.method, headers: { ...headers, "x-client-ip": req.ip ?? "" }, timeout: 15_000 }, (answer) => {
    res.writeHead(answer.statusCode ?? 502, answer.headers);
    answer.pipe(res);
  });
  onward.on("timeout", () => onward.destroy(new Error("The sign-in server took too long.")));
  onward.on("error", (e) => {
    if (res.headersSent) return void res.destroy();
    reportError(e, { msg: "sign-in server" });
    res.status(503).json({ msg: "Sign-in is starting. Try again in a minute." });
  });
  res.on("close", () => onward.destroy());
  req.pipe(onward);
};
