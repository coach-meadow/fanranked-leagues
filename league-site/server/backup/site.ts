/** This site's own backup: its lines on the way out, and a file on the way in. */
import { Transform, type Readable } from "stream";
import { createGunzip } from "zlib";
import { siteOwned } from "../setup/access";
import { AccountError, readPassword } from "../accounts/accounts";
import { MIGRATIONS, stateOf, withClient } from "../database";
import { SITE_VERSION } from "../health/version";
import { siteFacts, siteSettings } from "../settings";
import { listAccounts, restoreAccounts } from "./accounts";
import { restoreBackup } from "./restore";
import { backupLines } from "./write";

/** Runs `send` with the backup's lines. The view of the database stays open until it is done. */
export async function withBackup(send: (lines: AsyncIterable<string>) => Promise<void>): Promise<void> {
  const accounts = await listAccounts();
  const about = { madeAt: new Date().toISOString(), site: siteFacts().name, owner: siteSettings().adminEmails[0], version: SITE_VERSION.number };
  await withClient((client) => send(backupLines(client, about, accounts)), { alone: false });
}

/** Packed. A full free database packs to well under this. */
const MAX_FILE = 200_000_000;
/** The line before the file: a password and little else. */
const MAX_FIRST_LINE = 1_000;

const noFirstLine = () => new AccountError("Send the owner's password on the first line, then the file.");

/** Takes the first line off what passes through, and hands it over. */
function firstLineOff(): { file: Transform; first: Promise<string> } {
  let head: Buffer | null = Buffer.alloc(0), size = 0;
  let found!: (line: string) => void, failed!: (e: Error) => void;
  const first = new Promise<string>((resolve, reject) => { found = resolve; failed = reject; });
  const file = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      if ((size += chunk.length) > MAX_FILE) return done(new AccountError("The backup is too big for this site.", 413));
      if (!head) return done(null, chunk);
      head = Buffer.concat([head, chunk]);
      const at = head.indexOf(10);
      if (at < 0 ? head.length > MAX_FIRST_LINE : at > MAX_FIRST_LINE) return done(noFirstLine());
      if (at < 0) return done();
      found(head.subarray(0, at).toString("utf8"));
      const rest = head.subarray(at + 1);
      head = null;
      done(null, rest);
    },
    flush(done) { done(head ? noFirstLine() : null); },
  });
  file.once("error", failed);
  return { file, first };
}

export async function restoreSite(body: Readable): Promise<{ owner: string; accounts: number }> {
  const { file, first } = firstLineOff();
  const text = createGunzip();
  // What goes wrong before the unpacking is heard by whoever reads it. Until someone does, an error is only kept.
  text.on("error", () => {});
  file.on("error", (e) => text.destroy(e));
  body.once("error", (e) => file.destroy(e)).once("aborted", () => file.destroy(new Error("The upload stopped.")));
  body.pipe(file).pipe(text);
  let undo: () => Promise<unknown> = async () => {};
  try {
    const password = await first.then((line) => readPassword(JSON.parse(line)?.password)).catch((e) => { throw e instanceof AccountError ? e : noFirstLine(); });
    return await withClient(async (client) => {
      if ((await stateOf(client)) === "other") throw new AccountError("This database already has other tables in it. Make a new Supabase project and use its connection string.", 409);
      if (siteOwned()) throw new AccountError("This site already has an owner. Sign in instead.", 409);
      const { head, accounts } = await restoreBackup(client, text, MIGRATIONS, async (r) => {
        undo = await restoreAccounts(r.accounts, r.head.owner, password);
      });
      return { owner: head.owner, accounts: accounts.length };
    });
  } catch (e) {
    await undo();
    throw e;
  } finally {
    body.unpipe(file);
    file.destroy();
    text.destroy();
    // Read to its end even when refused: a browser still sending never sees the answer.
    body.resume();
  }
}
