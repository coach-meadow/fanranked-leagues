import { siteAddress } from "../../league-site/identity";
/**
 * Verified search-engine bots, by IP, for the one place the site serves
 * something a normal visitor cannot see: the full text of a Pro article, so
 * Google and Bing can index it under the paywalled-content markup
 * (Article.isAccessibleForFree=false + hasPart cssSelector). Google's rule
 * is that this is not cloaking only when the page carries that markup, and
 * our rule is that "Googlebot" means an address in Google's published
 * ranges, never a user-agent string: the site's crawler check matches any
 * UA containing "bot", which anyone can send.
 *
 * Ranges (fetched, cached 24h, stale kept on fetch failure, nothing verified
 * until the first fetch succeeds):
 *   Google  https://developers.google.com/static/search/apis/ipranges/googlebot.json
 *   Bing    https://www.bing.com/toolbox/bingbot.json
 *   Cloudflare https://www.cloudflare.com/ips-v4 and /ips-v6
 *
 * Client address: the site sits behind Cloudflare, then Railway's proxy
 * (Express trust proxy = 1), so req.ip is the address that reached Railway.
 * When that address is a Cloudflare edge, the real client is in
 * CF-Connecting-IP; when it is not (someone hit the origin directly), the
 * header is untrusted and req.ip itself is the client. Either way the
 * candidate must then sit inside Google's or Bing's ranges.
 */
import type { Request } from "express";
import { fetchWithTimeout } from "./http";

const SOURCES = {
  google: "https://developers.google.com/static/search/apis/ipranges/googlebot.json",
  bing: "https://www.bing.com/toolbox/bingbot.json",
  cfV4: "https://www.cloudflare.com/ips-v4",
  cfV6: "https://www.cloudflare.com/ips-v6",
} as const;

const TTL_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 8000;

export interface Cidr {
  v6: boolean;
  base: bigint;
  bits: number;
}

/** Parse "a.b.c.d" to a 32-bit integer, or null. */
export function parseV4(ip: string): bigint | null {
  const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  let n = 0n;
  for (let i = 1; i <= 4; i++) {
    const o = Number(m[i]);
    if (o > 255) return null;
    n = (n << 8n) | BigInt(o);
  }
  return n;
}

/** Parse an IPv6 address (with "::" and embedded v4 forms) to a 128-bit integer, or null. */
export function parseV6(ip: string): bigint | null {
  let s = ip.trim();
  const zone = s.indexOf("%");
  if (zone !== -1) s = s.slice(0, zone);
  if (!/^[0-9a-fA-F:.]+$/.test(s) || s.split("::").length > 2) return null;
  // Embedded IPv4 tail ("::ffff:1.2.3.4").
  const lastColon = s.lastIndexOf(":");
  if (s.includes(".") && lastColon !== -1) {
    const v4 = parseV4(s.slice(lastColon + 1));
    if (v4 == null) return null;
    s = `${s.slice(0, lastColon)}:${(v4 >> 16n).toString(16)}:${(v4 & 0xffffn).toString(16)}`;
  }
  const [head, tail] = s.split("::");
  const headParts = head ? head.split(":") : [];
  const tailParts = tail !== undefined && tail ? tail.split(":") : [];
  if (s.includes("::")) {
    const missing = 8 - headParts.length - tailParts.length;
    if (missing < 0) return null;
    const parts = [...headParts, ...Array(missing).fill("0"), ...tailParts];
    return joinV6(parts);
  }
  if (headParts.length !== 8) return null;
  return joinV6(headParts);
}

function joinV6(parts: string[]): bigint | null {
  let n = 0n;
  for (const p of parts) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(p)) return null;
    n = (n << 16n) | BigInt(parseInt(p, 16));
  }
  return n;
}

/** Normalise an address to {v6, value}. IPv4-mapped IPv6 collapses to v4. */
export function parseIp(ip: string): { v6: boolean; value: bigint } | null {
  const v4 = parseV4(ip);
  if (v4 != null) return { v6: false, value: v4 };
  const v6 = parseV6(ip);
  if (v6 == null) return null;
  // ::ffff:a.b.c.d
  if (v6 >> 32n === 0xffffn) return { v6: false, value: v6 & 0xffffffffn };
  return { v6: true, value: v6 };
}

export function parseCidr(cidr: string): Cidr | null {
  const [addr, bitsStr] = cidr.trim().split("/");
  const parsed = parseIp(addr);
  if (!parsed) return null;
  const max = parsed.v6 ? 128 : 32;
  const bits = bitsStr === undefined ? max : Number(bitsStr);
  if (!Number.isInteger(bits) || bits < 0 || bits > max) return null;
  const mask = bits === 0 ? 0n : ((1n << BigInt(bits)) - 1n) << BigInt(max - bits);
  return { v6: parsed.v6, base: parsed.value & mask, bits };
}

export function ipInCidrs(ip: string, cidrs: Cidr[]): boolean {
  const parsed = parseIp(ip);
  if (!parsed) return false;
  const max = parsed.v6 ? 128 : 32;
  for (const c of cidrs) {
    if (c.v6 !== parsed.v6) continue;
    const mask = c.bits === 0 ? 0n : ((1n << BigInt(c.bits)) - 1n) << BigInt(max - c.bits);
    if ((parsed.value & mask) === c.base) return true;
  }
  return false;
}

interface RangeSet {
  at: number;
  cidrs: Cidr[];
}
const cache: Partial<Record<keyof typeof SOURCES, RangeSet>> = {};
const inflight: Partial<Record<keyof typeof SOURCES, Promise<Cidr[]>>> = {};

async function fetchText(url: string): Promise<string> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetchWithTimeout(url, { timeoutMs: FETCH_TIMEOUT_MS, signal: ctl.signal, headers: { "User-Agent": `LeagueSite/1.0 (+${siteAddress()})` } });
    if (!res.ok) throw new Error(`${url} -> ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(t);
  }
}

function parseRanges(key: keyof typeof SOURCES, text: string): Cidr[] {
  if (key === "cfV4" || key === "cfV6") {
    return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map(parseCidr).filter((c): c is Cidr => c != null);
  }
  const json = JSON.parse(text) as { prefixes?: Array<{ ipv4Prefix?: string; ipv6Prefix?: string }> };
  return (json.prefixes ?? [])
    .map((p) => p.ipv4Prefix ?? p.ipv6Prefix ?? "")
    .filter(Boolean)
    .map(parseCidr)
    .filter((c): c is Cidr => c != null);
}

async function ranges(key: keyof typeof SOURCES): Promise<Cidr[]> {
  const hit = cache[key];
  if (hit && Date.now() - hit.at < TTL_MS) return hit.cidrs;
  if (!inflight[key]) {
    inflight[key] = fetchText(SOURCES[key])
      .then((text) => {
        const cidrs = parseRanges(key, text);
        if (cidrs.length === 0) throw new Error(`${key}: empty range list`);
        cache[key] = { at: Date.now(), cidrs };
        return cidrs;
      })
      .catch((err) => {
        console.warn(`[verifiedBots] ${key} ranges fetch failed: ${err instanceof Error ? err.message : err}`);
        // Keep serving a stale list; with nothing cached nothing verifies.
        return hit?.cidrs ?? [];
      })
      .finally(() => {
        delete inflight[key];
      });
  }
  return inflight[key]!;
}

/** Warm the caches at boot so the first crawler hit does not pay the fetch. */
export function warmVerifiedBotRanges(): void {
  for (const key of Object.keys(SOURCES) as Array<keyof typeof SOURCES>) void ranges(key);
}

const SEARCH_BOT_UA = /Googlebot|Google-InspectionTool|bingbot/i;

/** The address to verify: CF-Connecting-IP when the request came through
 *  Cloudflare, else the address that reached us. */
export async function clientAddress(req: Request): Promise<string | null> {
  const [cfV4, cfV6] = await Promise.all([ranges("cfV4"), ranges("cfV6")]);
  return addressVia(req, cfV4, cfV6);
}

/**
 * clientAddress without waiting, for hot synchronous paths such as the rate
 * limiter: uses whatever Cloudflare ranges are in memory (warmed at boot by
 * warmVerifiedBotRanges, refreshed by every clientAddress call). It never
 * fetches. Until the first fetch lands nothing counts as a Cloudflare edge,
 * so the answer is the peer address, as before.
 */
export function clientAddressCached(req: Request): string | null {
  return addressVia(req, cache.cfV4?.cidrs ?? [], cache.cfV6?.cidrs ?? []);
}

/** CF-Connecting-IP only when the peer is a Cloudflare edge; else the peer itself. */
function addressVia(req: Request, cfV4: Cidr[], cfV6: Cidr[]): string | null {
  const peer = (req.ip || req.socket?.remoteAddress || "").replace(/^::ffff:/, "");
  if (!peer) return null;
  const viaCloudflare = ipInCidrs(peer, cfV4) || ipInCidrs(peer, cfV6);
  if (viaCloudflare) {
    const h = req.headers["cf-connecting-ip"];
    const cf = (Array.isArray(h) ? h[0] : h)?.trim();
    return cf || peer;
  }
  return peer;
}

/** Test seam: install Cloudflare ranges without a network fetch. */
export function setCloudflareRangesForTest(v4: string[], v6: string[] = []): void {
  const parse = (list: string[]) => list.map(parseCidr).filter((c): c is Cidr => c != null);
  cache.cfV4 = { at: Date.now(), cidrs: parse(v4) };
  cache.cfV6 = { at: Date.now(), cidrs: parse(v6) };
}

/**
 * True only when the user agent claims to be Googlebot or Bingbot AND the
 * client address sits inside that engine's published ranges. Everything else
 * (other crawlers, AI fetchers, UA spoofers, fetch failures) is false and
 * gets the teaser.
 */
export async function isVerifiedSearchBot(req: Request): Promise<boolean> {
  const ua = String(req.headers["user-agent"] ?? "");
  if (!SEARCH_BOT_UA.test(ua)) return false;
  try {
    const ip = await clientAddress(req);
    if (!ip) return false;
    const google = /Googlebot|Google-InspectionTool/i.test(ua);
    const list = await ranges(google ? "google" : "bing");
    return ipInCidrs(ip, list);
  } catch {
    return false;
  }
}
