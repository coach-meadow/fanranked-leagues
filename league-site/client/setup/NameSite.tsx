/** The site's name, logo and color, with a look at its header as they change. */
import { useEffect, useRef, useState } from "react";
import { DEFAULT_SITE_NAME, SITE_NAME_MAX } from "@shared/hosted/siteSetup";
import { Field } from "../accounts/fields";
import { paintSite } from "../siteColor";
import { SITE } from "../siteFacts";
import { saveSite } from "./api";
import { Fields, FileField, linkClass, StepForm } from "./parts";

/** Null is the usual green, as the stylesheet has it. */
const COLORS: { hex: string | null; name: string }[] = [
  { hex: null, name: "Green" }, { hex: "#1c3a5e", name: "Navy" }, { hex: "#b3261e", name: "Red" },
  { hex: "#c4570c", name: "Orange" }, { hex: "#5b3a8c", name: "Purple" }, { hex: "#22282f", name: "Black" },
];
const USUAL = "hsl(100 55% 35%)";
/** A picture is drawn small, and this wide a PNG is always under what the server takes. */
const LOGO_SIZES = [256, 192, 128];
const LOGO_TEXT_MAX = 270_000;

/** The picture in a browser's own PNG, no bigger than it will ever be drawn. */
async function shrink(file: File): Promise<string> {
  const picture = await createImageBitmap(file).catch(() => { throw new Error("That picture could not be read. Use a PNG, JPEG or WebP."); });
  const canvas = document.createElement("canvas");
  let out = "";
  for (const size of LOGO_SIZES) {
    const by = Math.min(1, size / Math.max(picture.width, picture.height));
    canvas.width = Math.max(1, Math.round(picture.width * by));
    canvas.height = Math.max(1, Math.round(picture.height * by));
    canvas.getContext("2d")!.drawImage(picture, 0, 0, canvas.width, canvas.height);
    out = canvas.toDataURL("image/png");
    if (out.length <= LOGO_TEXT_MAX) break;
  }
  picture.close();
  return out;
}

export function NameSite() {
  const [name, setName] = useState(SITE.name === DEFAULT_SITE_NAME ? "" : SITE.name);
  const [color, setColor] = useState(SITE.color);
  /** Undefined leaves the saved one alone. */
  const [logo, setLogo] = useState<string | null>();
  const [unread, setUnread] = useState<string | null>(null);
  const look = useRef<HTMLDivElement>(null), picker = useRef<HTMLInputElement>(null);
  useEffect(() => { if (look.current) paintSite(color, look.current); }, [color]);
  const shown = logo === undefined ? SITE.logo : logo;
  const swatches = COLORS.some((c) => c.hex === color) ? COLORS : [...COLORS, { hex: color, name: "Yours" }];
  const take = async (file: File | null) => {
    if (!file) return;
    setUnread(null);
    try { setLogo(await shrink(file)); } catch (e) { setUnread((e as Error).message); }
  };
  // The page's name, color and logo are written into it by the server, so it is read again.
  const save = async () => { await saveSite({ name, color, logo }); window.location.assign("/setup?after=name"); await new Promise(() => {}); };
  return (
    <StepForm go="Save and continue" send={save}>
      <Fields>
        <Field label="Site Name" maxLength={SITE_NAME_MAX} value={name} onValue={setName} />
        <div className="space-y-1.5">
          <FileField label="Logo" pick={picker} accept="image/png,image/jpeg,image/webp" onFile={(f) => void take(f)} />
          {unread && <p role="alert" className="text-sm text-destructive">{unread}</p>}
          {shown && <button type="button" className={`${linkClass} text-sm`} onClick={() => { setLogo(null); if (picker.current) picker.current.value = ""; }}>Remove logo</button>}
        </div>
        <fieldset>
          <legend className="text-sm font-medium">Color</legend>
          <div className="mt-2 flex flex-wrap gap-2.5">
            {swatches.map((c) => (
              <label key={c.name} className="relative h-11 w-11 cursor-pointer rounded-full border-4 border-background ring-1 ring-border has-[:checked]:ring-[3px] has-[:checked]:ring-foreground has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-4 has-[:focus-visible]:outline-ring" style={{ background: c.hex ?? USUAL }}>
                <input type="radio" name="color" className="sr-only" aria-label={c.name} checked={color === c.hex} onChange={() => setColor(c.hex)} />
              </label>
            ))}
          </div>
        </fieldset>
      </Fields>
      <div ref={look} aria-hidden className="mt-5 flex items-center gap-3 rounded-lg border border-border bg-background px-4 py-3.5">
        {shown && <img src={shown} alt="" className="h-7 w-7 shrink-0 rounded-full object-cover" />}
        <span className="min-w-0 flex-1 break-words font-display text-2xl leading-none">{name || "Your League"}</span>
        <span className="shrink-0 rounded-md bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground">Sign in</span>
      </div>
    </StepForm>
  );
}
