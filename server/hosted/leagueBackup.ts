/**
 * Nightly full-league backups and restore to any day (Fantrax Premium parity,
 * Sep 26 2026). Table: hosted_league_backups.
 *
 * A snapshot is built entirely inside Postgres: one jsonb_agg per table, so
 * the nightly run moves no league data through the app server. Restore reads
 * it back with jsonb_populate_record, RESTORE_CHUNK_ROWS rows a statement, also inside Postgres, so every
 * column type (numeric, date, timestamptz, text[], jsonb) round-trips exactly.
 *
 * What a backup holds: the league row and every per-league table below, league chat and the league's
 * notification rows among them.
 * What it leaves out, on purpose:
 *   - draft chat and the message board (hosted_draft_chat, hosted_board_posts/votes): conversation, not league
 *     state; left out.
 *   - push tokens and subscriptions: per user, not per league.
 *   - Discord guild link and message map: integration wiring; restoring an old
 *     webhook token would break the link.
 * League settings restore too, except SETTINGS_KEPT_ON_RESTORE (co-commissioners,
 * API token, Discord, members' notification and hide preferences), which keep
 * today's values.
 *   - hosted_player_values: a derived nightly price cache, rebuilt from rosters.
 *   - global tables (scoring events, day schedule, ingest log), users, players. It is append-only history, and the restore itself is logged there.
 */
import { sql, type SQL } from "drizzle-orm";
import { clockNow } from "../lib/clock";
import { etDate } from "../../shared/hosted/etTime";
import { hostedLeagueAudit } from "../../shared/models/hostedLeagues";
import { type HostedDb } from "./core/db";
import { DraftEngineError } from "./core/errors";
import { tableExists } from "./schemaProbe";
import { notDemoSettings } from "./demoLeagues";
import { notTestLeagueSql } from "./testLeague";
import { rowsOf } from "./rows";

export const BACKUPS_TABLE = "hosted_league_backups";
export const BACKUP_VERSION = 1;
export const KEEP_NIGHTLY = 30;
export const KEEP_PRE_RESTORE = 5;
export const MANUAL_PER_DAY = 5;
export const BACKUPS_MISSING_MESSAGE = "League backups are not switched on yet. The backup table has not been created.";

/**
 * pre_rollover (COMM-5): taken by the season rollover before it changes anything; every one is kept, like manual.
 * pre_keepers: taken by the keeper cut before it releases anyone, and read back by Undo Keeper Cut; kept
 * like manual. The kind column is varchar(12).
 */
export type BackupKind = "nightly" | "manual" | "pre_restore" | "pre_rollover" | "pre_keepers";

/** Tables keyed directly by league_id, restored by delete-and-reinsert. */
export const LEAGUE_TABLES = [
  "hosted_franchises",
  "hosted_rosters",
  "hosted_roster_history",
  "hosted_contracts",
  "hosted_lineups",
  "hosted_cap_ledger",
  "hosted_waiver_claims",
  "hosted_faab_ledger",
  "hosted_trades",
  "hosted_trade_flags",
  "hosted_trade_snapshots",
  "hosted_transactions",
  "hosted_matchups",
  "hosted_standings_snapshots",
  "hosted_dues_ledger",
  "hosted_drafts",
  "hosted_draft_picks",
  "hosted_arbitration",
  "hosted_daily_picks",
  "hosted_box_entries",
  "hosted_bracket_picks",
  "hosted_side_games",
  "hosted_intl_prospects",
  "hosted_season_archive",
  "hosted_season_history",
  // The keeper ledger's rows (migration 0134, Nov 16 2026); skipped where the table does not exist yet.
  "hosted_keeper_ledger",
  // Tables added since, so a restore that puts seats back puts back who co-manages each team,
  // its invite links, the contract history and the blind auction's lots and bids. Each is skipped where the table
  // does not exist yet (migrations 0133, 0135, 0136) and in a backup taken before it was listed here.
  "hosted_team_managers",
  "hosted_team_manager_invites",
  "hosted_contract_history",
  "hosted_blind_lots",
  "hosted_blind_bids",
  // Football Playoff Draft round results (spec F8b): keyed by league and franchise, restored with the franchises.
  "hosted_fb_round_results",
  // WP10 10.16: a restore brings league chat back too, and the league's notification rows. Both key
  // on league_id; they sit after hosted_franchises and hosted_drafts, which their franchise and draft ids name.
  "hosted_league_chat",
  "hosted_notifications",
] as const;

/** A restore reinserts a table this many rows at a time, so a 10,000-member pool's picks never ride one statement. */
export const RESTORE_CHUNK_ROWS = 500;

/** Tables keyed by draft_id, reached through the league's drafts. */
export const DRAFT_TABLES = ["hosted_draft_selections", "hosted_draft_queues", "hosted_draft_events"] as const;

/** Captured in every snapshot, never touched by a restore. */
export const SNAPSHOT_ONLY_TABLES = ["hosted_league_audit"] as const;

/**
 * Rows a new backup leaves out, by table and kind. In hosted_season_history these are an imported
 * league's past seasons (HISTORY_KINDS), the Fantrax Helper's raw pages (fx_bundle) and the trade caches the site
 * rebuilds: written by an import or a cache rebuild, never by league play, and nearly the whole league for an imported
 * one (Cleveland Rocks: 33.7 of 34.4 MB). The nightly copy rewrote them every night, and from Dec 6 Cleveland Rocks'
 * copy timed out every night while saturating the pool. The table's other kinds stay in every backup: the Roster
 * Refresh sync base (host_sync_base) moves with the rosters, and commissioners' pick answers (trade_pickfix) are typed
 * by hand.
 *
 * The payload's leftOut names what a backup left out; a restore then deletes and puts back only the table's other
 * rows, so the left-out ones stay as they are today. An older backup with no leftOut restores the whole table, as
 * before, and the pre_restore copy taken before it then holds the whole table, so that restore can be undone.
 */
export const BACKUP_LEFT_OUT_KINDS: Readonly<Record<string, readonly string[]>> = {
  hosted_season_history: [
    "standings", "matchups", "draft", "transactions", "rosters", "fx_bundle",
    "trade_summary", "trade_values", "trade_ledger", "trade_stints", "trade_teamlog",
  ],
};

const kindList = (kinds: readonly string[]) => sql.join(kinds.map((k) => sql`${k}`), sql`, `);

/** League row columns a restore keeps as they are now: identity, the commissioner who is restoring, the invite link. */
const LEAGUE_KEEP = new Set(["id", "commissioner_user_id", "invite_code", "created_at", "updated_at", "settings"]);

/**
 * League settings keys a restore keeps at today's values; every other
 * setting comes back from the backup. Co-commissioners; the API token (a revoked token
 * must not come back); the Discord webhook and switches (the guild link lives in its own
 * table, which restore never touches); and each member's own preferences: notification
 * switches (notifyPrefs) and the hide-this-league flag (memberPrefs). Team locks too: a team locked for unpaid dues stays locked. The dues payout account
 * (dues.stripeAccountId) also keeps today's value while the rest of dues comes back.
 */
export const SETTINGS_KEPT_ON_RESTORE = ["commissioners", "api", "discord", "notifyPrefs", "memberPrefs", "teamLocks", "teamPermissions", "handoff"] as const;

/** The refusal of a restore while a draft is under way. */
export const DRAFT_LIVE_RESTORE_MESSAGE = "A draft is under way. Finish it or cancel it before restoring a backup. A paused draft can go back to the Before Keeper Cut backup its start took.";

/**
 * Why a restore cannot run now, or null: never while a draft is under way, since it rewrites the draft's
 * rows under the clock. One way back is left open: a paused draft may
 * go back to a Before Keeper Cut backup that holds that draft still scheduled, the backup its own start took before
 * the keeper cut released anyone. A running draft is paused first, so no clock fires during the restore.
 */
export async function restoreRefusal(tx: HostedDb, leagueId: string, backupId?: string): Promise<string | null> {
  if (!(await tableExists(tx, "hosted_drafts"))) return null;
  const live: { id: string; status: string }[] = rowsOf(await tx.execute(sql`select id, status from hosted_drafts where league_id = ${leagueId}::uuid and status in ('active', 'paused')`));
  if (!live.length) return null;
  if (!backupId || live.some((d) => d.status !== "paused")) return DRAFT_LIVE_RESTORE_MESSAGE;
  const ids = live.map((d) => String(d.id));
  const held = rowsOf(await tx.execute(sql`
    select e->>'id' as id from hosted_league_backups b, jsonb_array_elements(coalesce(b.payload->'tables'->'hosted_drafts', '[]'::jsonb)) e
    where b.id = ${backupId}::uuid and b.kind = 'pre_keepers' and e->>'status' = 'scheduled'`)).map((r) => String(r.id));
  return ids.every((id) => held.includes(id)) ? null : DRAFT_LIVE_RESTORE_MESSAGE;
}

const q = (ident: string) => `"${ident.replace(/"/g, '""')}"`;
type PgFailure = { code?: unknown; cause?: { code?: unknown } } | null | undefined;
const isMissingRelation = (e: unknown) => ((e as PgFailure)?.code ?? (e as PgFailure)?.cause?.code) === "42P01";

let missingLogged = false;
export async function backupsOn(db: HostedDb): Promise<boolean> {
  const ok = await tableExists(db, BACKUPS_TABLE);
  if (!ok && !missingLogged) {
    missingLogged = true;
    console.warn("[league-backup] hosted_league_backups is missing (migration 0089 not applied); backups are off");
  }
  return ok;
}

export class BackupsMissingError extends DraftEngineError {
  constructor() { super("backups_missing", BACKUPS_MISSING_MESSAGE); }
}

async function requireOn(db: HostedDb) {
  if (!(await backupsOn(db))) throw new BackupsMissingError();
}

async function presentTables(db: HostedDb, names: readonly string[]): Promise<string[]> {
  const out: string[] = [];
  for (const t of names) if (await tableExists(db, t)) out.push(t);
  return out;
}

export interface BackupRow { id: string; leagueId: string; takenOn: string; kind: BackupKind; bytes: number; createdBy: string | null; createdAt: string }

const toRow = (r: any): BackupRow => ({
  id: String(r.id),
  leagueId: String(r.league_id),
  takenOn: typeof r.taken_on === "string" ? r.taken_on.slice(0, 10) : new Date(r.taken_on).toISOString().slice(0, 10),
  kind: r.kind,
  bytes: Number(r.bytes ?? 0),
  createdBy: r.created_by ?? null,
  createdAt: new Date(r.created_at).toISOString(),
});

/** A table whose read takes this long is named in the log, so a slow backup points at its cause. */
export const SLOW_TABLE_MS = 5_000;

/** One table's read failed (a timeout, usually); the message names the table. */
export class BackupTableError extends Error {
  constructor(public table: string, cause: unknown) {
    super(`${table}: ${(cause as any)?.message ?? cause}`);
    this.name = "BackupTableError";
    (this as any).cause = cause;
  }
}

/**
 * Write one snapshot of one league. Every row is read and written inside
 * Postgres; the app only sees the new row's id and size.
 *
 * One statement per table: the snapshot used to be a single
 * statement reading every table at once. For one large league it ran past the
 * two-minute query limit every night, slowed the database for everyone while it
 * ran, and never said which table was the slow one. Each table is now read on
 * its own into a transaction-scoped staging table and the backup row is
 * assembled from that, all in one transaction: a failure leaves no partial
 * backup, and the error names the table.
 */
export async function snapshotLeague(db: HostedDb, leagueId: string, opts: { kind?: BackupKind; actor?: string | null; nowMs?: number; slowTableMs?: number; extra?: Record<string, unknown>; fullTables?: readonly string[] } = {}): Promise<BackupRow> {
  await requireOn(db);
  const kind = opts.kind ?? "manual";
  const takenOn = etDate(opts.nowMs ?? clockNow());
  const slowMs = opts.slowTableMs ?? SLOW_TABLE_MS;
  const direct = await presentTables(db, [...LEAGUE_TABLES, ...SNAPSHOT_ONLY_TABLES]);
  // BACKUP_LEFT_OUT_KINDS rows stay out unless the caller takes the table whole (a pre_restore copy before restoring an older backup).
  const leftOut: Record<string, readonly string[]> = {};
  for (const t of direct) if (BACKUP_LEFT_OUT_KINDS[t] && !(opts.fullTables ?? []).includes(t)) leftOut[t] = BACKUP_LEFT_OUT_KINDS[t];
  const viaDraft = (await tableExists(db, "hosted_drafts")) ? await presentTables(db, DRAFT_TABLES) : [];

  const write = async (tx: HostedDb): Promise<BackupRow> => {
    // Dropped at commit; cleared first because a restore takes its pre-restore snapshot inside its own transaction.
    await tx.execute(sql`create temp table if not exists hosted_backup_parts (name text primary key, data jsonb not null) on commit drop`);
    await tx.execute(sql`delete from hosted_backup_parts`);
    const stage = async (t: string, where: any) => {
      const started = Date.now();
      try {
        await tx.execute(sql`insert into hosted_backup_parts (name, data)
          select ${t}::text, coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) from ${sql.raw(q(t))} x where ${where}`);
      } catch (e) {
        throw new BackupTableError(t, e);
      }
      const ms = Date.now() - started;
      if (ms >= slowMs) console.warn(`[league-backup] ${leagueId}: ${t} took ${ms} ms to read`);
    };
    for (const t of direct) await stage(t, leftOut[t] ? sql`x.league_id = ${leagueId}::uuid and x.kind not in (${kindList(leftOut[t])})` : sql`x.league_id = ${leagueId}::uuid`);
    for (const t of viaDraft) await stage(t, sql`x.draft_id in (select d.id from hosted_drafts d where d.league_id = ${leagueId}::uuid)`);
    const r = await tx.execute(sql`
      with p as (
        select jsonb_build_object(
          'version', ${BACKUP_VERSION}::int,
          'leagueId', ${leagueId}::text,
          'takenAt', now(),
          'league', (select to_jsonb(l) from hosted_leagues l where l.id = ${leagueId}::uuid),
          'tables', (select coalesce(jsonb_object_agg(s.name, s.data), '{}'::jsonb) from hosted_backup_parts s),
          'extra', ${JSON.stringify(opts.extra ?? {})}::jsonb,
          'leftOut', ${JSON.stringify(leftOut)}::jsonb
        ) as j
      )
      insert into hosted_league_backups (league_id, taken_on, kind, payload, bytes, created_by)
      select ${leagueId}::uuid, ${takenOn}::date, ${kind}::text, p.j, octet_length(p.j::text), ${opts.actor ?? null}::text from p
      returning id, league_id, taken_on, kind, bytes, created_by, created_at`);
    await tx.execute(sql`delete from hosted_backup_parts`);
    return toRow(rowsOf(r)[0]);
  };

  const row = await db.transaction(write);
  await pruneBackups(db, leagueId);
  return row;
}

/** Keep the last 30 nightly and the last 5 pre-restore copies; every manual backup stays. */
export async function pruneBackups(db: HostedDb, leagueId: string): Promise<number> {
  const r = await db.execute(sql`
    delete from hosted_league_backups where id in (
      select id from (
        select id, kind, row_number() over (partition by kind order by taken_on desc, created_at desc) as rn
        from hosted_league_backups where league_id = ${leagueId}::uuid and kind in ('nightly', 'pre_restore')
      ) x
      where (x.kind = 'nightly' and x.rn > ${KEEP_NIGHTLY}::int) or (x.kind = 'pre_restore' and x.rn > ${KEEP_PRE_RESTORE}::int)
    ) returning id`);
  return rowsOf(r).length;
}

/** Newest first; never reads the payload. */
export async function listBackups(db: HostedDb, leagueId: string): Promise<BackupRow[]> {
  await requireOn(db);
  const r = await db.execute(sql`
    select id, league_id, taken_on, kind, bytes, created_by, created_at from hosted_league_backups
    where league_id = ${leagueId}::uuid order by taken_on desc, created_at desc limit 200`);
  return rowsOf(r).map(toRow);
}

/** Back Up Now: at most five a day per league. */
export async function manualBackup(db: HostedDb, leagueId: string, actor: string, nowMs = clockNow()): Promise<BackupRow> {
  await requireOn(db);
  const today = etDate(nowMs);
  const r = await db.execute(sql`select count(*)::int as n from hosted_league_backups where league_id = ${leagueId}::uuid and kind = 'manual' and taken_on = ${today}::date`);
  if (Number(rowsOf(r)[0]?.n ?? 0) >= MANUAL_PER_DAY) {
    throw new DraftEngineError("rate_limited", `A league can take ${MANUAL_PER_DAY} manual backups a day. The nightly backup still runs.`);
  }
  return snapshotLeague(db, leagueId, { kind: "manual", actor, nowMs });
}

async function columnsOf(tx: HostedDb, table: string): Promise<Set<string>> {
  const r = await tx.execute(sql`select column_name from information_schema.columns where table_schema = 'public' and table_name = ${table}`);
  return new Set(rowsOf(r).map((c) => String(c.column_name)));
}

/** Columns present both in the backup's rows for this table and in the live table today. */
async function sharedColumns(tx: HostedDb, backupId: string, table: string): Promise<string[]> {
  const live = await columnsOf(tx, table);
  const r = await tx.execute(sql`
    select distinct k from hosted_league_backups b,
      jsonb_array_elements(coalesce(b.payload->'tables'->${table}::text, '[]'::jsonb)) e,
      jsonb_object_keys(e) k
    where b.id = ${backupId}::uuid`);
  return rowsOf(r).map((x) => String(x.k)).filter((k) => live.has(k));
}

/**
 * Put one table's rows back from a backup, RESTORE_CHUNK_ROWS at a time (WP10 10.9): each statement reads one slice of
 * the backup's array (by ordinal position), so a big pool's picks never ride a single insert. Only the columns both the
 * backup and the live table have; `where` filters the rows (this league's). The caller deleted today's rows first.
 */
async function reinsertTable(tx: HostedDb, backupId: string, t: string, where: SQL): Promise<number> {
  const cols = await sharedColumns(tx, backupId, t);
  if (cols.length === 0) return 0;
  const total = Number(rowsOf(await tx.execute(sql`
    select jsonb_array_length(coalesce(b.payload->'tables'->${t}::text, '[]'::jsonb)) as n from hosted_league_backups b where b.id = ${backupId}::uuid`))[0]?.n ?? 0);
  const list = sql.raw(cols.map(q).join(", "));
  const sel = sql.raw(cols.map((c) => `r.${q(c)}`).join(", "));
  let n = 0;
  for (let from = 0; from < total; from += RESTORE_CHUNK_ROWS) {
    const r = await tx.execute(sql`
      insert into ${sql.raw(q(t))} (${list})
      select ${sel} from hosted_league_backups b,
        jsonb_array_elements(b.payload->'tables'->${t}::text) with ordinality as a(e, i),
        jsonb_populate_record(null::${sql.raw(q(t))}, a.e) r
      where b.id = ${backupId}::uuid and a.i > ${from}::int and a.i <= ${from + RESTORE_CHUNK_ROWS}::int and ${where}
      returning 1`);
    n += rowsOf(r).length;
  }
  return n;
}

/** One backup's row (no payload), its `extra` and the league settings it holds, or null when it is not this league's. */
export async function backupFor(db: HostedDb, leagueId: string, backupId: string): Promise<{ row: BackupRow; extra: Record<string, any>; settings: Record<string, any> } | null> {
  await requireOn(db);
  const r = rowsOf(await db.execute(sql`
    select id, league_id, taken_on, kind, bytes, created_by, created_at, coalesce(payload->'extra', '{}'::jsonb) as extra,
      coalesce(payload->'league'->'settings', '{}'::jsonb) as settings
    from hosted_league_backups where id = ${backupId}::uuid and league_id = ${leagueId}::uuid`))[0];
  return r ? { row: toRow(r), extra: r.extra ?? {}, settings: r.settings ?? {} } : null;
}

/**
 * Put some of a league's tables (keyed by league_id, from LEAGUE_TABLES) back from one backup, inside the caller's
 * transaction: today's rows for this league go, the backup's come back. Nothing else changes; no pre-restore copy is
 * taken (the caller's own backup is the way back). The keeper cut's undo restores rosters and salaries this way.
 */
/** Does this backup hold a copy of table `t` (a backup taken before a table existed holds none)? */
export async function backupHasTable(tx: HostedDb, backupId: string, t: string): Promise<boolean> {
  const r = rowsOf(await tx.execute(sql`select coalesce(payload->'tables', '{}'::jsonb) ? ${t}::text as has from hosted_league_backups where id = ${backupId}::uuid`))[0];
  return r?.has === true;
}

export async function restoreTablesFrom(tx: HostedDb, leagueId: string, backupId: string, tables: readonly (typeof LEAGUE_TABLES)[number][]): Promise<Record<string, number>> {
  const present = await presentTables(tx, tables);
  const counts: Record<string, number> = {};
  for (const t of present) await tx.execute(sql`delete from ${sql.raw(q(t))} where league_id = ${leagueId}::uuid`);
  for (const t of present) counts[t] = await reinsertTable(tx, backupId, t, sql`r.league_id = ${leagueId}::uuid`);
  return counts;
}

/**
 * Put the league row back from a backup, inside the caller's transaction: every column but its identity, commissioner,
 * invite link and timestamps (LEAGUE_KEEP), and its settings except the keys kept at today's values
 * (SETTINGS_KEPT_ON_RESTORE: present today, kept; absent today, dropped). restoreLeague and a contract league's Undo
 * Rollover read it. The caller checked the backup holds the league row.
 */
export async function restoreLeagueRowFrom(tx: HostedDb, leagueId: string, backupId: string): Promise<void> {
  const live = await columnsOf(tx, "hosted_leagues");
  const keysR = await tx.execute(sql`select jsonb_object_keys(payload->'league') as k from hosted_league_backups where id = ${backupId}::uuid`);
  const cols = rowsOf(keysR).map((x) => String(x.k)).filter((k) => live.has(k) && !LEAGUE_KEEP.has(k));
  const sets = cols.map((c) => `${q(c)} = r.${q(c)}`);
  const kept = SETTINGS_KEPT_ON_RESTORE.map((k) => `'${k}'`).join(", ");
  sets.push(`settings = (coalesce(r.settings, '{}'::jsonb) - array[${kept}]::text[])
    || (select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) from jsonb_each(coalesce(h.settings, '{}'::jsonb)) e where e.key in (${kept}))`);
  sets.push("updated_at = now()");
  // The dues payout account keeps today's value: set only by the server, never rewound by a restore.
  const acct = rowsOf(await tx.execute(sql`select settings->'dues'->'stripeAccountId' as acct from hosted_leagues where id = ${leagueId}::uuid`))[0]?.acct ?? null;
  await tx.execute(sql`
    update hosted_leagues h set ${sql.raw(sets.join(", "))}
    from hosted_league_backups b, jsonb_populate_record(null::hosted_leagues, b.payload->'league') r
    where b.id = ${backupId}::uuid and h.id = ${leagueId}::uuid`);
  await tx.execute(acct == null
    ? sql`update hosted_leagues set settings = settings #- '{dues,stripeAccountId}' where id = ${leagueId}::uuid and settings->'dues' ? 'stripeAccountId'`
    : sql`update hosted_leagues set settings = settings || jsonb_build_object('dues', coalesce(settings->'dues', '{}'::jsonb) || jsonb_build_object('stripeAccountId', ${JSON.stringify(acct)}::jsonb)) where id = ${leagueId}::uuid`);
}

export interface RestoreResult { restoredFrom: BackupRow; preRestore: BackupRow; tables: Record<string, number> }

/**
 * Put a league back to the state in one backup. First writes a pre_restore
 * copy of the league as it is now, then, in one transaction, deletes and
 * reinserts every backed-up table for this league only, updates the league
 * row, and logs the restore. Chat gets a note once it commits.
 */
export async function restoreLeague(db: HostedDb, leagueId: string, backupId: string, actor: string, nowMs = clockNow()): Promise<RestoreResult> {
  await requireOn(db);
  const result = await db.transaction(async (tx) => {
    const b = rowsOf(await tx.execute(sql`
      select id, league_id, taken_on, kind, bytes, created_by, created_at,
        (payload->>'version')::int as version,
        (select coalesce(array_agg(k), '{}') from jsonb_object_keys(coalesce(payload->'tables', '{}'::jsonb)) k) as tables,
        (payload ? 'league' and jsonb_typeof(payload->'league') = 'object') as has_league,
        coalesce(payload->'leftOut', '{}'::jsonb) as left_out
      from hosted_league_backups where id = ${backupId}::uuid`))[0];
    if (!b || String(b.league_id) !== leagueId) throw new DraftEngineError("not_found", "That backup was not found for this league.");
    if (Number(b.version) !== BACKUP_VERSION) throw new DraftEngineError("bad_backup", "That backup was written by an older version and cannot be restored.");
    const refused = await restoreRefusal(tx, leagueId, backupId);
    if (refused) throw new DraftEngineError("draft_live", refused);
    const inBackup = new Set<string>(Array.isArray(b.tables) ? b.tables.map(String) : String(b.tables ?? "").replace(/[{}]/g, "").split(",").filter(Boolean));

    // Kinds this backup left out stay as they are today. An older backup (no leftOut) rewrites the whole table,
    // so the copy that undoes this restore takes that table whole too.
    const backupLeftOut: Record<string, string[]> = b.left_out && typeof b.left_out === "object" ? b.left_out : {};
    const keptOut = (t: string): string[] => (Array.isArray(backupLeftOut[t]) ? backupLeftOut[t].map(String) : []);
    const fullTables = Object.keys(BACKUP_LEFT_OUT_KINDS).filter((t) => inBackup.has(t) && keptOut(t).length === 0);
    const preRestore = await snapshotLeague(tx, leagueId, { kind: "pre_restore", actor, nowMs, fullTables });

    const direct = (await presentTables(tx, LEAGUE_TABLES)).filter((t) => inBackup.has(t));
    const viaDraft = (await presentTables(tx, DRAFT_TABLES)).filter((t) => inBackup.has(t));
    const counts: Record<string, number> = {};
    const ofLeagueDrafts = sql`(select d.id from hosted_drafts d where d.league_id = ${leagueId}::uuid)`;

    // Children first, while today's drafts still say which draft ids belong to this league.
    for (const t of viaDraft) await tx.execute(sql`delete from ${sql.raw(q(t))} where draft_id in ${ofLeagueDrafts}`);
    for (const t of direct) {
      const out = keptOut(t);
      await tx.execute(out.length
        ? sql`delete from ${sql.raw(q(t))} where league_id = ${leagueId}::uuid and kind not in (${kindList(out)})`
        : sql`delete from ${sql.raw(q(t))} where league_id = ${leagueId}::uuid`);
    }

    for (const t of direct) counts[t] = await reinsertTable(tx, backupId, t, sql`r.league_id = ${leagueId}::uuid`);
    // Only rows whose draft is one of this league's restored drafts.
    for (const t of viaDraft) counts[t] = await reinsertTable(tx, backupId, t, sql`r.draft_id in ${ofLeagueDrafts}`);
    // A restored notification that was still pending on the backup day and is due by now would send a stale
    // notice; it is marked superseded. Ones scheduled for later (a draft reminder for a draft still to come) keep.
    if (direct.includes("hosted_notifications")) {
      await tx.execute(sql`update hosted_notifications set status = 'superseded' where league_id = ${leagueId}::uuid and status = 'pending' and scheduled_at < ${new Date(nowMs)}`);
    }

    // A restored draft that was scheduled for a time now past would start within seconds (the clock worker starts
    // any scheduled draft whose time has come) and, in a keeper league, cut keepers again (DEV1, Dec 4 2026). It comes
    // back with no start time; the commissioner sets a new one.
    if (direct.includes("hosted_drafts")) {
      await tx.execute(sql`update hosted_drafts set scheduled_at = null where league_id = ${leagueId}::uuid and status = 'scheduled' and scheduled_at <= ${new Date(nowMs)}`);
    }

    if (b.has_league) await restoreLeagueRowFrom(tx, leagueId, backupId);

    const restoredFrom = toRow(b);
    await tx.insert(hostedLeagueAudit).values({
      leagueId,
      actorUserId: actor,
      action: "league_restored",
      payload: { backupId, takenOn: restoredFrom.takenOn, kind: restoredFrom.kind, preRestoreId: preRestore.id, tables: counts },
    });
    return { restoredFrom, preRestore, tables: counts };
  });

  try {
    const { postSystemMessage } = await import("./fun/onboarding");
    await postSystemMessage(db, leagueId, `The commissioner restored the league to its ${result.restoredFrom.kind === "nightly" ? "nightly backup" : "backup"} from ${result.restoredFrom.takenOn}. Teams and who manages them, rosters, standings, moves, dues payments, settings and league chat are back to that day. Team locks and permissions, the API token, Discord and everyone's notification settings are unchanged.`);
  } catch (e: any) {
    console.warn("[league-backup] chat note failed:", e?.message ?? e);
  }
  return result;
}

/**
 * The nightly run: one backup per hosted league per day. Read-only samples
 * are skipped; a league already backed up today is skipped, so a rerun is
 * harmless.
 */
export async function nightlyBackups(db: HostedDb, nowMs = clockNow()): Promise<{ leagues: number; taken: number; skipped: number; failed: number }> {
  const out = { leagues: 0, taken: 0, skipped: 0, failed: 0 };
  if (!(await backupsOn(db))) return out;
  const today = etDate(nowMs);
  let leagues: any[];
  try {
    leagues = rowsOf(await db.execute(sql`
      select l.id, exists (select 1 from hosted_league_backups b where b.league_id = l.id and b.kind = 'nightly' and b.taken_on = ${today}::date) as done
      from hosted_leagues l
      where coalesce(l.visibility, '') <> 'sample' and ${notDemoSettings(sql`l.settings`)} and ${notTestLeagueSql(sql`l.settings`)}
      order by l.created_at`));
  } catch (e) {
    if (isMissingRelation(e)) return out;
    throw e;
  }
  out.leagues = leagues.length;
  for (const l of leagues) {
    if (l.done) { out.skipped++; continue; }
    try {
      await snapshotLeague(db, String(l.id), { kind: "nightly", actor: null, nowMs });
      out.taken++;
    } catch (e: any) {
      out.failed++;
      console.error(`[league-backup] ${l.id}:`, e?.message ?? e);
    }
  }
  return out;
}

/** Test hook. */
export function resetBackupLog() { missingLogged = false; }
