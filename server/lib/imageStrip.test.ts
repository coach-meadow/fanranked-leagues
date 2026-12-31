/**
 * stripImageMetadata (imageStrip.ts): what a phone photo carries inside it (EXIF with GPS, the phone, the time; XMP;
 * the ICC profile; PNG text) never reaches the stored copy, the photo stays the right way up, the caller's size cap
 * holds on what is stored (the upload decoded once, whatever the steps), and anything that is not a readable picture is
 * refused as ImageStripError, never thrown raw. Every picture here is made on the spot with sharp; nothing is read from
 * disk or the network. The helper's sharp is a spy over the real one, so a test can see each decode and each step.
 *
 * Run with --experimental-test-module-mocks.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { crc32, deflateSync } from "node:zlib";
import sharp from "sharp";
import { sniffImageMime } from "./imageSniff";

/** One step the helper ran: its format and options, and the width it resized to (none at full size). */
interface StepSeen { format?: string; options?: Record<string, unknown>; width?: number }
/** What the helper handed sharp since the last watch(): the upload's own bytes (a decode) or decoded pixels (a step). */
const seen = { decodes: [] as unknown[], steps: [] as StepSeen[] };
const watch = () => { seen.decodes = []; seen.steps = []; return seen; };
const spy = Object.assign((input?: any, options?: any) => {
  const pipeline: any = sharp(input, options);
  if (!options?.raw) {
    seen.decodes.push(input);
    return pipeline;
  }
  const step: StepSeen = {};
  seen.steps.push(step);
  for (const method of ["resize", "png", "jpeg", "webp"]) {
    const real = pipeline[method].bind(pipeline);
    pipeline[method] = (o: any) => {
      if (method === "resize") step.width = o.width;
      else Object.assign(step, { format: method, options: o });
      return real(o);
    };
  }
  return pipeline;
}, sharp);
mock.module("sharp", { defaultExport: spy });
const { ImageStripError, STRIP_MAX_PIXELS, STRIP_SKIP_RATIO, stripImageMetadata, withStripSlot, STRIP_CONCURRENCY } = await import("./imageStrip");

const XMP = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" dc:creator="SENTINEL-XMP"/></rdf:RDF></x:xmpmeta>';
/** What a phone writes: its make and model, the time, and where the photo was taken (a GPS IFD). */
const PHONE_EXIF = {
  IFD0: { Make: "SENTINEL-MAKE", Model: "SENTINEL-MODEL", DateTime: "2026:11:01 12:00:00" },
  IFD3: { GPSLatitudeRef: "N", GPSLatitude: "34/1 5/1 3000/100", GPSLongitudeRef: "W", GPSLongitude: "118/1 14/1 2000/100" },
};
const SENTINELS = ["SENTINEL-MAKE", "SENTINEL-MODEL", "SENTINEL-XMP", "SENTINEL-TEXT", "2026:11:01"];

/** The GPS tags in an EXIF block as sharp's metadata() hands it over: IFD0's GPSInfo pointer (0x8825), followed. */
function gpsTagsOf(exif: Buffer | undefined): number[] {
  if (!exif) return [];
  // A JPEG's block starts "Exif\0\0"; a PNG's eXIf chunk is the TIFF data alone.
  const header = exif.indexOf("Exif\0\0");
  const t = header >= 0 ? exif.subarray(header + 6) : exif;
  const le = t.toString("ascii", 0, 2) === "II";
  const u16 = (o: number) => (le ? t.readUInt16LE(o) : t.readUInt16BE(o));
  const u32 = (o: number) => (le ? t.readUInt32LE(o) : t.readUInt32BE(o));
  const ifd = (at: number) => Array.from({ length: u16(at) }, (_, i) => ({ tag: u16(at + 2 + i * 12), value: u32(at + 10 + i * 12) }));
  const gps = ifd(u32(4)).find((e) => e.tag === 0x8825);
  return gps ? ifd(gps.value).map((e) => e.tag) : [];
}

/** 60 x 40: the left half red, the right half blue, so a turn shows which way it went. */
function halves(width = 60, height = 40): ReturnType<typeof sharp> {
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw.set(x < width / 2 ? [220, 20, 20] : [20, 20, 220], (y * width + x) * 3);
  return sharp(raw, { raw: { width, height, channels: 3 } });
}
/** Noise: a picture that does not compress, so its size moves with the quality it is saved at. */
function noise(width: number, height: number, channels: 3 | 4 = 3): ReturnType<typeof sharp> {
  const raw = Buffer.alloc(width * height * channels);
  for (let i = 0; i < raw.length; i++) raw[i] = (Math.imul(i + 1, 2654435761) >>> 24) & 0xff;
  return sharp(raw, { raw: { width, height, channels } });
}
/** A phone photo held sideways: orientation 6 (turn 90 degrees clockwise to show), GPS EXIF, XMP and a P3 profile. */
const phoneJpeg = () => halves().jpeg({ quality: 95 }).withExif(PHONE_EXIF).withXmp(XMP).withIccProfile("p3").withMetadata({ orientation: 6 }).toBuffer();

const pngChunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};
/** A PNG with chunks put in after its header (IHDR ends at byte 33). */
const withChunks = (png: Buffer, ...chunks: Buffer[]) => Buffer.concat([png.subarray(0, 33), ...chunks, png.subarray(33)]);

async function pixel(buf: Buffer, x: number, y: number): Promise<number[]> {
  const { data, info } = await sharp(buf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (y * info.width + x) * info.channels;
  return Array.from(data.subarray(at, at + 3));
}
const near = (got: number[], want: number[], what: string) => assert.ok(got.every((v, i) => Math.abs(v - want[i]) <= 40), `${what}: ${got} vs ${want}`);

/** Nothing saved inside the picture survives: no EXIF (so no GPS), no XMP, no ICC, no orientation, no PNG text. */
async function assertClean(out: Buffer, what: string) {
  const meta = await sharp(out).metadata();
  assert.deepEqual(
    { exif: meta.exif, xmp: meta.xmp, iptc: meta.iptc, icc: meta.icc, orientation: meta.orientation, comments: meta.comments },
    { exif: undefined, xmp: undefined, iptc: undefined, icc: undefined, orientation: undefined, comments: undefined },
    what,
  );
  for (const s of SENTINELS) assert.ok(!out.includes(s), `${what}: "${s}" is still in the bytes`);
  assert.ok(!out.includes("Exif\0\0"), `${what}: an EXIF block is still in the bytes`);
}

test("a phone JPEG with GPS EXIF comes out with no EXIF and no GPS, no XMP and no ICC profile, still a JPEG", async () => {
  const input = await phoneJpeg();
  const before = await sharp(input).metadata();
  assert.deepEqual(gpsTagsOf(before.exif), [1, 2, 3, 4], "the photo carries a GPS position: latitude and longitude with their refs");
  assert.ok(before.xmp && before.icc && before.orientation === 6, "and XMP, a P3 profile and its orientation");
  for (const s of ["SENTINEL-MAKE", "SENTINEL-XMP"]) assert.ok(input.includes(s));
  const out = await stripImageMetadata(input, "image/jpeg");
  await assertClean(out, "jpeg");
  assert.deepEqual(gpsTagsOf((await sharp(out).metadata()).exif), [], "sharp reads no GPS back");
  assert.equal(sniffImageMime(out), "image/jpeg");
});

test("a Display P3 photo's colours are converted to sRGB before its profile is dropped, so they look the same without it", async () => {
  // sRGB (30, 200, 60) saved in P3, as an iPhone saves its photos: the file holds other numbers for the same green.
  const p3 = await sharp({ create: { width: 16, height: 16, channels: 3, background: { r: 30, g: 200, b: 60 } } }).jpeg({ quality: 100 }).withIccProfile("p3").toBuffer();
  const asStored = Array.from((await sharp(p3).keepIccProfile().raw().toBuffer()).subarray(0, 3));
  assert.ok(Math.abs(asStored[0] - 30) > 40, `the file's own numbers are P3's: ${asStored}`);
  const out = await stripImageMetadata(p3, "image/jpeg");
  assert.equal((await sharp(out).metadata()).icc, undefined);
  const shown = await pixel(out, 8, 8);
  assert.ok(shown.every((v, i) => Math.abs(v - [30, 200, 60][i]) <= 8), `read as sRGB with no profile, the same green: ${shown}`);
});

test("the orientation is baked into the pixels: a sideways photo comes out turned the right way up, with no tag left to turn it again", async () => {
  const out = await stripImageMetadata(await phoneJpeg(), "image/jpeg");
  const meta = await sharp(out).metadata();
  assert.deepEqual([meta.width, meta.height, meta.orientation], [40, 60, undefined], "60 x 40 stored, shown 40 x 60");
  // Turned 90 degrees clockwise, the stored left half (red) is now the top and the right half (blue) the bottom.
  near(await pixel(out, 20, 5), [220, 20, 20], "top");
  near(await pixel(out, 20, 55), [20, 20, 220], "bottom");
  // A photo with no orientation is not turned.
  const upright = await stripImageMetadata(await halves().jpeg().withExif(PHONE_EXIF).toBuffer(), "image/jpeg");
  const um = await sharp(upright).metadata();
  assert.deepEqual([um.width, um.height], [60, 40]);
  near(await pixel(upright, 5, 20), [220, 20, 20], "left stays left");
});

test("a PNG loses its EXIF (GPS included), its ICC profile and its text chunks; a plain one keeps every pixel", async () => {
  const plain = await noise(48, 32).png().toBuffer();
  const input = withChunks(await noise(48, 32).png().withExif(PHONE_EXIF).toBuffer(), pngChunk("tEXt", Buffer.from("Comment\0SENTINEL-TEXT")));
  const before = await sharp(input).metadata();
  assert.deepEqual(gpsTagsOf(before.exif), [1, 2, 3, 4]);
  assert.deepEqual(before.comments, [{ keyword: "Comment", text: "SENTINEL-TEXT" }]);
  const out = await stripImageMetadata(input, "image/png");
  await assertClean(out, "png");
  assert.equal(sniffImageMime(out), "image/png");
  const [a, b] = await Promise.all([sharp(plain).raw().toBuffer(), sharp(out).raw().toBuffer()]);
  assert.ok(a.equals(b), "lossless: the same pixels");
  await assertClean(await stripImageMetadata(await halves().png().withIccProfile("p3").withExif(PHONE_EXIF).toBuffer(), "image/png"), "png with a profile");
});

test("a palette PNG stays a palette PNG and does not balloon; transparency is kept", async () => {
  const input = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 0, g: 160, b: 0, alpha: 0.5 } } }).png({ palette: true }).toBuffer();
  const out = await stripImageMetadata(input, "image/png");
  const meta = await sharp(out).metadata();
  assert.equal(meta.isPalette, true);
  assert.equal(meta.hasAlpha, true);
  assert.ok(out.length <= input.length * 1.5, `${out.length} against ${input.length}`);
});

test("a WebP loses its EXIF (GPS included), XMP and ICC profile, still a WebP the right way up", async () => {
  const input = await halves().webp({ quality: 95 }).withExif(PHONE_EXIF).withXmp(XMP).withIccProfile("p3").withMetadata({ orientation: 6 }).toBuffer();
  assert.deepEqual(gpsTagsOf((await sharp(input).metadata()).exif), [1, 2, 3, 4]);
  const out = await stripImageMetadata(input, "image/webp");
  await assertClean(out, "webp");
  assert.equal(sniffImageMime(out), "image/webp");
  const meta = await sharp(out).metadata();
  assert.deepEqual([meta.width, meta.height], [40, 60]);
});

test("an animated WebP keeps its frames, delays and loop, and loses its EXIF", async () => {
  const frames = await Promise.all([0, 1, 2].map((i) => sharp({ create: { width: 16, height: 16, channels: 3, background: { r: i * 100, g: 40, b: 0 } } }).raw().toBuffer()));
  const input = await sharp(Buffer.concat(frames), { raw: { width: 16, height: 48, channels: 3, pageHeight: 16 } }).webp({ loop: 3, delay: [100, 200, 300] }).withExif(PHONE_EXIF).toBuffer();
  assert.equal((await sharp(input).metadata()).pages, 3);
  const out = await stripImageMetadata(input, "image/webp");
  await assertClean(out, "animated webp");
  const meta = await sharp(out).metadata();
  assert.deepEqual([meta.pages, meta.delay, meta.loop, meta.width], [3, [100, 200, 300], 3, 16]);
  // Made smaller to fit a cap, it is still four frames with their delays.
  const noisy = await Promise.all([0, 1, 2, 3].map((f) => noise(120, 90 + f).extract({ left: 0, top: f, width: 120, height: 90 }).raw().toBuffer()));
  const big = await sharp(Buffer.concat(noisy), { raw: { width: 120, height: 360, channels: 3, pageHeight: 90 } }).webp({ quality: 30, loop: 0, delay: [50, 60, 70, 80] }).toBuffer();
  const small = await stripImageMetadata(big, "image/webp", { maxBytes: big.length });
  const sm = await sharp(small).metadata();
  assert.ok(small.length <= big.length);
  assert.deepEqual([sm.pages, sm.delay], [4, [50, 60, 70, 80]]);
  assert.ok(sm.width! < 120, `${sm.width}`);
});

test("the cap holds on what is stored: a picture that passed it is never refused because the redraw came out bigger", async () => {
  // Saved at a lower quality than ours, so the high-quality redraw outgrows the original.
  for (const [type, input] of [
    ["image/jpeg", await noise(320, 240).jpeg({ quality: 40 }).toBuffer()],
    ["image/webp", await noise(320, 240).webp({ quality: 30 }).toBuffer()],
    ["image/png", await noise(160, 120).png({ palette: true, quality: 30, colours: 16 }).toBuffer()],
  ] as const) {
    const free = await stripImageMetadata(input, type);
    const cap = input.length;
    if (type !== "image/png") assert.ok(free.length > cap, `${type}: the first redraw (${free.length}) is over the original (${cap}), or this proves nothing`);
    const out = await stripImageMetadata(input, type, { maxBytes: cap });
    assert.ok(out.length <= cap, `${type}: ${out.length} stored against a cap of ${cap}`);
    assert.equal(sniffImageMime(out), type);
    await assertClean(out, `${type} under the cap`);
  }
  // Nothing fits a cap no picture can meet: refused as too large, not stored over it.
  const png = await noise(160, 120).png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer();
  await assert.rejects(stripImageMetadata(png, "image/png", { maxBytes: 10 }), (e: unknown) => e instanceof ImageStripError && e.reason === "too_large");
});

test("a PNG over the cap tries lossless without filters, then a quality 100 palette, before the lower palettes and smaller sizes", async () => {
  // A busy screenshot in 200 colours, scattered: big as lossless RGB, where sharp's adaptive filters do worst.
  const raw = Buffer.alloc(200 * 120 * 3);
  const colours = Array.from({ length: 200 }, (_, i) => [(i * 37) % 256, (i * 91) % 256, (i * 151) % 256]);
  let r = 12345;
  for (let p = 0; p < 200 * 120; p++) {
    r ^= r << 13; r ^= r >>> 17; r ^= r << 5;
    raw.set(colours[(r >>> 0) % 200], p * 3);
  }
  const png = await sharp(raw, { raw: { width: 200, height: 120, channels: 3 } }).png().toBuffer();
  const [adaptive, none] = await Promise.all([true, false].map((a) => sharp(png).png({ compressionLevel: 9, adaptiveFiltering: a, palette: false }).toBuffer()));
  const cap = none.length - 1;
  assert.ok(none.length < adaptive.length && adaptive.length <= STRIP_SKIP_RATIO * cap, `${adaptive.length} / ${none.length}: the fixture must leave the lossless steps to run`);
  const s = watch();
  const out = await stripImageMetadata(png, "image/png", { maxBytes: cap });
  assert.deepEqual(s.steps, [
    { format: "png", options: { compressionLevel: 9, adaptiveFiltering: true, palette: false } },
    { format: "png", options: { compressionLevel: 9, adaptiveFiltering: false, palette: false } },
    { format: "png", options: { compressionLevel: 9, palette: true, quality: 100 } },
  ], "lossless, lossless without filters, then the quality 100 palette, which fits");
  const meta = await sharp(out).metadata();
  assert.deepEqual([meta.isPalette, meta.width], [true, 200], "at full size");
  assert.ok((await sharp(out).removeAlpha().raw().toBuffer()).equals(raw), "200 colours fit a palette exactly: not one pixel moved");
  // A cap the lossless try without filters meets stops there, still lossless.
  const kept = await stripImageMetadata(png, "image/png", { maxBytes: none.length });
  assert.deepEqual([kept.length, (await sharp(kept).metadata()).isPalette], [none.length, false]);
});

test("a first redraw more than twice over the cap skips the other full-size steps and goes straight to the smaller sizes", async () => {
  const input = await noise(400, 300).jpeg({ quality: 15 }).toBuffer();
  const first = await stripImageMetadata(input, "image/jpeg");
  const s = watch();
  const out = await stripImageMetadata(input, "image/jpeg", { maxBytes: Math.floor(first.length / (STRIP_SKIP_RATIO + 0.5)) });
  assert.deepEqual(s.steps[0], { format: "jpeg", options: { quality: 90 } });
  assert.deepEqual(s.steps[1], { format: "jpeg", options: { quality: 70 }, width: 300 }, "no quality 80 or 70 at full size: on to 0.75 of the width");
  assert.ok(s.steps.slice(1).every((st) => st.width! < 400), JSON.stringify(s.steps));
  assert.ok((await sharp(out).metadata()).width! < 400);
  // Under twice over, the next full-size quality is still tried first.
  const t = watch();
  await stripImageMetadata(input, "image/jpeg", { maxBytes: Math.floor(first.length / 1.2) });
  assert.deepEqual(t.steps[1], { format: "jpeg", options: { quality: 80 } });
});

test("the upload is decoded once, however many steps run: every step encodes from the decoded pixels", async () => {
  const input = await noise(1600, 1200).jpeg({ quality: 10 }).withMetadata({ orientation: 6 }).toBuffer();
  const s = watch();
  const out = await stripImageMetadata(input, "image/jpeg", { maxBytes: Math.floor(input.length / 3) });
  assert.equal(s.decodes.length, 1, "one decode of the upload");
  assert.equal(s.decodes[0], input);
  assert.ok(s.steps.length >= 3, `${s.steps.length} steps`);
  const meta = await sharp(out).metadata();
  assert.ok(out.length <= input.length / 3);
  assert.ok(meta.height! > meta.width!, "still turned the right way up through the smaller sizes");
});

test("a picture redrawn under the cap at a smaller size keeps its shape", async () => {
  const input = await noise(400, 200).jpeg({ quality: 90 }).toBuffer();
  const out = await stripImageMetadata(input, "image/jpeg", { maxBytes: Math.floor(input.length / 4) });
  const meta = await sharp(out).metadata();
  assert.ok(out.length <= input.length / 4);
  assert.ok(meta.width! < 400 && Math.abs(meta.width! / meta.height! - 2) < 0.05, `${meta.width} x ${meta.height}`);
});

test("bytes that are not a readable picture are refused as unreadable, never a raw sharp error", async () => {
  const real = await noise(300, 200).jpeg({ quality: 60 }).toBuffer();
  const pad = (head: number[] | string) => Buffer.concat([Buffer.from(head as any), Buffer.alloc(240, 7)]);
  const cases: [string, Buffer][] = [
    ["empty", Buffer.alloc(0)],
    ["words", Buffer.from("this is not a picture at all, just some words")],
    ["a PNG header and junk", pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])],
    ["a JPEG header and junk", pad([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1])],
    ["a WebP header and junk", pad("RIFF\0\x01\0\0WEBPVP8 ")],
    ["a JPEG cut in half", real.subarray(0, real.length >> 1)],
    ["an SVG", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>')],
  ];
  for (const [what, bytes] of cases) {
    for (const type of ["image/png", "image/jpeg", "image/webp"] as const) {
      await assert.rejects(stripImageMetadata(bytes, type), (e: unknown) => e instanceof ImageStripError && e.reason === "unreadable" && e.message === "Image could not be read", `${what} as ${type}`);
    }
  }
});

test("a small file that claims a huge canvas is refused before it is decoded", async () => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(10_000, 0);
  ihdr.writeUInt32BE(10_000, 4);
  ihdr.set([8, 2], 8);
  const bomb = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk("IHDR", ihdr), pngChunk("IDAT", deflateSync(Buffer.alloc(100))), pngChunk("IEND", Buffer.alloc(0))]);
  assert.ok(10_000 * 10_000 > STRIP_MAX_PIXELS);
  await assert.rejects(stripImageMetadata(bomb, "image/png"), (e: unknown) => e instanceof ImageStripError && e.reason === "too_many_pixels" && e.message === "Image is too large (25 megapixels max)");
  assert.equal(STRIP_MAX_PIXELS, 25_000_000);
  // A 24 MP phone photo still fits.
  assert.ok(5712 * 4284 <= STRIP_MAX_PIXELS);
});

test("a picture comes out as the type it is stored under, whatever the bytes were: a GIF or a mislabelled JPEG", async () => {
  const jpeg = await halves().jpeg().withExif(PHONE_EXIF).toBuffer();
  const asPng = await stripImageMetadata(jpeg, "image/png");
  assert.equal(sniffImageMime(asPng), "image/png");
  await assertClean(asPng, "jpeg stored as png");
  const gif = await halves().gif().toBuffer();
  assert.equal(sniffImageMime(await stripImageMetadata(gif, "image/webp")), "image/webp");
  await assert.rejects(stripImageMetadata(jpeg, "image/gif" as any), TypeError, "only the stored types");
});

test("no more than STRIP_CONCURRENCY strips run at once; the rest wait their turn, in order, and a failure frees its slot", async () => {
  let running = 0, most = 0;
  const order: number[] = [];
  const gates: (() => void)[] = [];
  const job = (i: number, fail = false) => withStripSlot(async () => {
    running++; most = Math.max(most, running); order.push(i);
    await new Promise<void>((resolve) => gates.push(resolve));
    running--;
    if (fail) throw new Error("bad picture");
    return i;
  });
  const settled = Promise.allSettled([job(0, true), job(1), job(2), job(3), job(4)]);
  const settle = () => new Promise((r) => setImmediate(r));
  for (let i = 0; i < 10 && gates.length; i++) { await settle(); gates.shift()!(); await settle(); }
  const results = await settled;
  assert.equal(most, STRIP_CONCURRENCY);
  assert.deepEqual(order, [0, 1, 2, 3, 4], "first come, first served");
  assert.equal(results[0].status, "rejected");
  assert.deepEqual(results.slice(1).map((r) => (r as PromiseFulfilledResult<number>).value), [1, 2, 3, 4]);
  // Every slot came back: a new strip starts at once.
  assert.equal(await withStripSlot(async () => "free"), "free");
});
