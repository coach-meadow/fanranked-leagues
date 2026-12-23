/**
 * A stand-in for a Supabase project's sign-in, for tests and trying a league site on one machine: accounts with
 * passwords, kept in memory. It answers the few addresses a league site calls, and checks no key.
 *
 *   npx tsx script/league-site/fakeSupabase.ts [port]      default 5998; set SUPABASE_URL to http://127.0.0.1:<port>
 */
import { randomUUID } from "crypto";
import { createServer, type Server } from "http";
import { pathToFileURL } from "url";

interface Account { id: string; email: string; password: string; meta: Record<string, unknown> }

export function fakeSupabase(port: number): Promise<{ server: Server; accounts: Map<string, Account> }> {
  const accounts = new Map<string, Account>();
  const user = (a: Account) => ({ id: a.id, aud: "authenticated", role: "authenticated", email: a.email, email_confirmed_at: new Date(0).toISOString(), user_metadata: a.meta, app_metadata: { provider: "email" }, identities: [], created_at: new Date(0).toISOString() });
  const part = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const exp = () => Math.floor(Date.now() / 1000) + 3600;
  const session = (a: Account) => ({ access_token: `${part({ alg: "none" })}.${part({ sub: a.id, exp: exp() })}.x`, refresh_token: a.id, token_type: "bearer", expires_in: 3600, expires_at: exp(), user: user(a) });
  const byToken = (header: string | undefined) => {
    try { return accounts.get(JSON.parse(Buffer.from(header!.split(".")[1], "base64url").toString()).sub); } catch { return undefined; }
  };
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {}, url = new URL(req.url!, "http://x"), id = /^\/auth\/v1\/admin\/users\/([\w-]+)$/.exec(url.pathname)?.[1];
    const send = (status: number, out: unknown) => void res.writeHead(status, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" }).end(JSON.stringify(out));
    const at = `${req.method} ${url.pathname}`;
    if (req.method === "OPTIONS") return send(200, {});
    if (at === "POST /auth/v1/admin/users") {
      if ([...accounts.values()].some((a) => a.email === body.email)) return send(422, { code: 422, error_code: "email_exists", msg: "A user with this email address has already been registered" });
      const a = { id: body.id ?? randomUUID(), email: body.email, password: body.password ?? "", meta: body.user_metadata ?? {} };
      accounts.set(a.id, a);
      return send(200, user(a));
    }
    if (at === "GET /auth/v1/admin/users") return send(200, { users: [...accounts.values()].map(user), aud: "authenticated" });
    const named = id ? accounts.get(id) : undefined;
    if (id && !named) return send(404, { code: 404, error_code: "user_not_found", msg: "User not found" });
    if (named && req.method === "PUT") { Object.assign(named, body.password && { password: body.password }, body.email && { email: body.email }); return send(200, user(named)); }
    if (named && req.method === "DELETE") { accounts.delete(named.id); return send(200, {}); }
    if (named) return send(200, user(named));
    if (at === "POST /auth/v1/token") {
      const a = url.searchParams.get("grant_type") === "refresh_token" ? accounts.get(body.refresh_token) : [...accounts.values()].find((x) => x.email === String(body.email).toLowerCase() && x.password === body.password);
      return a ? send(200, session(a)) : send(400, { code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" });
    }
    const me = byToken(req.headers.authorization);
    if (at === "GET /auth/v1/user") return me ? send(200, user(me)) : send(403, { code: 403, error_code: "bad_jwt", msg: "invalid JWT" });
    if (at === "PUT /auth/v1/user" && me) { if (body.password) me.password = body.password; return send(200, user(me)); }
    if (at === "POST /auth/v1/logout") return send(200, {});
    send(404, { msg: `The stand-in does not answer ${at}` });
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ server, accounts })));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.argv[2]) || 5998;
  void fakeSupabase(port).then(() => console.log(`Stand-in sign-in on http://127.0.0.1:${port}`));
}
