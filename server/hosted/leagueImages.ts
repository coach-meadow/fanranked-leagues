/**
 * Pictures a league member uploads: a team or league logo, or a picture posted in league chat. One store for the
 * website's routes (hostedFun.routes.ts) and the iPhone app's (server/mobile/appImages.ts): the bytes go in
 * blurb_images and are served from /api/images/<id>, to anyone with the link. So nothing saved inside a picture is
 * kept: each is redrawn without its EXIF (a phone photo's GPS location, phone and time), XMP or ICC profile, turned
 * the right way up, before it is stored (server/lib/imageStrip.ts). `created_by` holds the uploader's email, which
 * account deletion clears (shared/account/deletionPlan.ts) while the picture stays for the league.
 */
import { blurbImages } from "../../shared/models/rankings";
import { sniffImageMime } from "../lib/imageSniff";
import { ImageStripError, stripImageMetadata, type StrippableImageType } from "../lib/imageStrip";
import { type HostedDb } from "./core/db";
import { DraftEngineError } from "./core/errors";

/** The types a league picture may be. */
export const LEAGUE_IMAGE_TYPES: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/webp"]);
/** What an upload route reads of a body before it stops (express.raw's limit): past it the request is a 413. */
export const LEAGUE_IMAGE_BODY_LIMIT = "1mb";
/** The most a stored picture may be. The website shrinks a logo to a 256 px square before it sends it. */
export const LEAGUE_IMAGE_MAX_BYTES = 600 * 1024;

/** The refusal for a picture over LEAGUE_IMAGE_MAX_BYTES. The app answers a body past LEAGUE_IMAGE_BODY_LIMIT with it too. */
export const IMAGE_TOO_LARGE = "Image is too large (600 KB max after resize)";
/** The refusal for bytes that pass the type checks but are not a picture that can be read (broken, cut off). */
export const IMAGE_UNREADABLE = "Image could not be read";

/** The type a Content-Type header names, without its parameters. */
export const imageContentType = (header: unknown): string => String(header ?? "").split(";")[0].trim().toLowerCase();

/**
 * A refusal of the picture itself: DraftEngineError("bad_image"), so the website's routes answer it as they always
 * have. `tooLarge` tells a caller that answers a size apart (the app's 413) which one it was.
 */
export class LeagueImageError extends DraftEngineError {
  constructor(message: string, readonly tooLarge = false) {
    super("bad_image", message);
  }
}

/**
 * Store one picture and answer its address (/api/images/<id>). Refused: a type outside LEAGUE_IMAGE_TYPES, an empty
 * body, one over LEAGUE_IMAGE_MAX_BYTES, and with `sniff`, bytes that are not the type the header named (the app's
 * uploads; the website's routes take the header's type, and a picture comes out as that type). What is stored is
 * the picture redrawn with nothing saved inside it, still within LEAGUE_IMAGE_MAX_BYTES; bytes that cannot be read
 * as a picture are refused (IMAGE_UNREADABLE).
 */
export async function storeLeagueImage(db: HostedDb, input: { contentType: string; body: unknown; createdBy: string | null }, opts: { sniff?: boolean } = {}): Promise<string> {
  const { contentType, body: buf } = input;
  if (!LEAGUE_IMAGE_TYPES.has(contentType)) throw new LeagueImageError("Use a PNG, JPEG or WebP image");
  if (!Buffer.isBuffer(buf) || buf.length === 0) throw new LeagueImageError("Empty image");
  if (buf.length > LEAGUE_IMAGE_MAX_BYTES) throw new LeagueImageError(IMAGE_TOO_LARGE, true);
  if (opts.sniff && sniffImageMime(buf) !== contentType) throw new LeagueImageError("Use a PNG, JPEG or WebP image");
  const data = await strippedLeagueImage(buf, contentType as StrippableImageType);
  const [row] = await (db as any).insert(blurbImages).values({ contentType, byteSize: data.length, data, createdBy: input.createdBy }).returning({ id: blurbImages.id });
  return `/api/images/${row.id}`;
}

/** The picture with nothing saved inside it, at most LEAGUE_IMAGE_MAX_BYTES; a refusal as LeagueImageError. */
async function strippedLeagueImage(buf: Buffer, contentType: StrippableImageType): Promise<Buffer> {
  try {
    return await stripImageMetadata(buf, contentType, { maxBytes: LEAGUE_IMAGE_MAX_BYTES });
  } catch (err) {
    if (!(err instanceof ImageStripError)) throw err;
    if (err.reason === "unreadable") throw new LeagueImageError(IMAGE_UNREADABLE);
    throw new LeagueImageError(err.reason === "too_large" ? IMAGE_TOO_LARGE : err.message, true);
  }
}
