/**
 * Serve a large, shared JSON payload from bytes built once: the serialized
 * body, a strong ETag, and brotli + gzip variants, memoized per source object.
 *
 * `/api/players?mode=` returns ~2 MB of JSON. `res.json()` re-stringified,
 * re-hashed (Express's weak ETag) and re-compressed it on every request,
 * even though the pool object only changes when a scrape or vote lands. The
 * pool cache hands back the same array instance until it rebuilds, so a
 * WeakMap keyed by that array holds the encoded bytes exactly as long as the
 * pool lives, with no TTL to keep in sync.
 *
 * The global `compression` middleware skips any response that already
 * carries a Content-Encoding header, so it never double-compresses these.
 */
import { createHash } from "crypto";
import { promisify } from "util";
import zlib from "zlib";
import type { Request, Response } from "express";
import type { TtlLruCache } from "../cache";

const brotli = promisify(zlib.brotliCompress);
const gzip = promisify(zlib.gzip);

export interface EncodedJson {
  /** UTF-8 JSON, byte-identical to `res.json(value)` with default settings. */
  body: Buffer;
  /** Quoted strong validator (no encoding suffix): over `body`, or the version ETag the caller gave encodeJson. */
  etag: string;
  /** Resolves to the compressed variants; built off the event loop (zlib thread pool). */
  compressed: Promise<{ br: Buffer; gzip: Buffer }>;
}

/** Brotli 5 is ~10x faster than the default 11 and within a few percent of its size on JSON. */
const BROTLI_QUALITY = 5;

/** `etag`, when given, is the validator to send instead of the body's hash (a version-keyed read already knows it). */
export function encodeJson(value: unknown, etag?: string): EncodedJson {
  const body = Buffer.from(JSON.stringify(value), "utf8");
  etag ??= `"${createHash("sha1").update(body).digest("base64url")}"`;
  const compressed = Promise.all([
    brotli(body, {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY,
        [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
        [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length,
      },
    }),
    gzip(body, { level: 6 }),
  ]).then(([br, gz]) => ({ br, gzip: gz }));
  // A failed compression must not surface as an unhandled rejection before
  // the first request awaits it; that request still sees the error.
  compressed.catch(() => {});
  return { body, etag, compressed };
}

/**
 * Memoize `encodeJson(project(source))` per source object. Returns a getter;
 * the projection and encoding run once per distinct `source`.
 */
export function memoEncodeJson<S extends object>(project: (source: S) => unknown): (source: S) => EncodedJson {
  const memo = new WeakMap<S, EncodedJson>();
  return (source: S) => {
    let hit = memo.get(source);
    if (!hit) {
      hit = encodeJson(project(source));
      memo.set(source, hit);
    }
    return hit;
  };
}

type Encoding = "br" | "gzip" | "identity";

/** The ETag sent for one encoding: a distinct strong validator per representation. */
export function etagFor(base: string, encoding: Encoding): string {
  return encoding === "identity" ? base : `${base.slice(0, -1)}-${encoding === "br" ? "br" : "gz"}"`;
}

/** True when If-None-Match names any representation of `base` (weak or strong form, any encoding). */
export function matchesEtag(ifNoneMatch: string | undefined, base: string): boolean {
  if (!ifNoneMatch) return false;
  if (ifNoneMatch.trim() === "*") return true;
  const accepted = new Set<string>([base, etagFor(base, "br"), etagFor(base, "gzip")]);
  return ifNoneMatch.split(",").some((tag) => accepted.has(tag.trim().replace(/^W\//, "")));
}

/**
 * A strong validator from the facts a body is built from (a format version,
 * the deploy, the rows' versions), so a read can answer 304 before it builds
 * anything. Quoted; deterministic for the same parts.
 */
export function versionEtag(parts: readonly (string | number | boolean | null)[]): string {
  return `"v${createHash("sha1").update(parts.join("\u001f")).digest("base64url")}"`;
}

/** The encoding a request gets: brotli whenever it is acceptable (browsers
 *  list gzip first at equal q, and the compression middleware breaks that tie
 *  toward br too), else gzip, else none. */
function negotiate(req: Request): Encoding {
  return req.acceptsEncodings("br") === "br"
    ? "br"
    : req.acceptsEncodings("gzip") === "gzip"
      ? "gzip"
      : "identity";
}

/**
 * Sets Vary and the ETag for the negotiated encoding; answers 304 and returns
 * true when If-None-Match names any representation of `etag`.
 */
export function answerNotModified(req: Request, res: Response, etag: string): boolean {
  res.vary("Accept-Encoding");
  res.set("ETag", etagFor(etag, negotiate(req)));
  if (!matchesEtag(req.get("If-None-Match"), etag)) return false;
  res.status(304).end();
  return true;
}

/**
 * Send `encoded` with conditional-GET and content negotiation. Caller sets
 * Cache-Control first. 304 is answered before touching the body.
 */
export async function sendEncodedJson(req: Request, res: Response, encoded: EncodedJson): Promise<void> {
  if (answerNotModified(req, res, encoded.etag)) return;
  const encoding = negotiate(req);
  res.set("Content-Type", "application/json; charset=utf-8");
  if (encoding === "identity") {
    res.end(encoded.body);
    return;
  }
  const variants = await encoded.compressed;
  // Set before the body so the compression middleware sees it and passes through.
  res.set("Content-Encoding", encoding);
  res.end(encoding === "br" ? variants.br : variants.gzip);
}

/**
 * A version-keyed read: the caller knows the ETag from a cheap version probe,
 * so a matching If-None-Match is answered 304 without building the body, and a
 * miss builds and encodes it once per ETag (`cache` merges concurrent misses
 * and never keeps a failed build). Returns "not-modified" when it answered 304.
 */
export async function sendVersionedJson(
  req: Request,
  res: Response,
  o: { etag: string; cacheControl: string; cache: TtlLruCache<EncodedJson>; ttlMs: number; build: () => Promise<unknown> },
): Promise<"not-modified" | "sent"> {
  res.set("Cache-Control", o.cacheControl);
  if (answerNotModified(req, res, o.etag)) return "not-modified";
  const encoded = await o.cache.getOrCompute(o.etag, o.ttlMs, async () => encodeJson(await o.build(), o.etag));
  await sendEncodedJson(req, res, encoded);
  return "sent";
}
