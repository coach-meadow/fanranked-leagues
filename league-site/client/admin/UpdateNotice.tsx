/** Over every page, for the site's owner: a newer version is out. Closed, it stays away until the next one. */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import type { SiteUpdate } from "@shared/hosted/siteHealth";
import { HOW_TO_UPDATE } from "@shared/hosted/siteSource";
import { ask } from "../ask";
import { useSiteAdmin } from "./siteAdmin";

const CLOSED = "league-site.update-closed";
const closed = () => { try { return localStorage.getItem(CLOSED); } catch { return null; } };
const link = "font-semibold underline underline-offset-4";

export function UpdateNotice() {
  const { isAdmin } = useSiteAdmin();
  const { data: update } = useQuery({ queryKey: ["/api/admin/update"], queryFn: () => ask<SiteUpdate | null>("GET", "/api/admin/update"), enabled: isAdmin, staleTime: 3_600_000, retry: false });
  const [shut, setShut] = useState(closed);
  if (!isAdmin || !update || update.number === shut) return null;
  const close = () => { setShut(update.number); try { localStorage.setItem(CLOSED, update.number); } catch { /* it comes back on the next page */ } };
  return (
    <div role="status" className="bg-foreground text-background">
      <div className="container mx-auto flex max-w-[1200px] items-center gap-4 px-4 py-2 text-sm">
        <div className="flex flex-1 flex-wrap gap-x-5 gap-y-1">
          <span>Version {update.number} is out</span>
          <a href={update.url} target="_blank" rel="noopener" className={link}>What changed</a>
          <a href={HOW_TO_UPDATE} target="_blank" rel="noopener" className={link}>How to update</a>
        </div>
        <button type="button" onClick={close} aria-label="Close" className="shrink-0 rounded p-1 hover:opacity-70"><X className="h-4 w-4" /></button>
      </div>
    </div>
  );
}
