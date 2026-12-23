/** Site Health's version: a newer one, whether the owner is emailed about them, and where a changed copy's code is. */
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { SiteHealth } from "@shared/hosted/siteHealth";
import { HOW_TO_UPDATE, SOURCE_URL } from "@shared/hosted/siteSource";
import { ask } from "../ask";
import { linkClass, Problem } from "../setup/parts";
import { siteChanged } from "../siteFacts";

export function VersionRows({ version, className }: { version: SiteHealth["version"]; className: string }) {
  const cache = useQueryClient();
  const [link, setLink] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (change: { sourceUrl?: string; updateEmail?: boolean }) => ask("PUT", "/api/admin/version", change),
    onSuccess: (_, { sourceUrl }) => {
      if (sourceUrl !== undefined) { siteChanged({ source: sourceUrl.trim() || SOURCE_URL }); setLink(null); }
      return cache.invalidateQueries({ queryKey: ["/api/admin/site-health"] });
    },
  });
  const { newer, updateEmail, sourceUrl } = version;
  return (
    <div className={className}>
      <div className="flex justify-between gap-4 py-3"><span className="font-semibold">Installed</span><span>{version.number}</span></div>
      {newer && <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-3"><span className="font-semibold">Version {newer.number} Is Out</span><span className="flex gap-5"><a href={newer.url} target="_blank" rel="noopener" className={linkClass}>What changed</a><a href={HOW_TO_UPDATE} target="_blank" rel="noopener" className={linkClass}>How to update</a></span></div>}
      {updateEmail !== null && <label className="flex items-center justify-between gap-4 py-3"><span className="font-semibold">Email Me About New Versions</span><Switch checked={updateEmail} disabled={save.isPending} onCheckedChange={(on) => save.mutate({ updateEmail: on })} /></label>}
      <div className="py-3">
        <div className="flex flex-wrap justify-between gap-x-4 gap-y-1">
          <span className="font-semibold">Source Code Link</span>
          {link === null && <button type="button" className={linkClass} onClick={() => setLink(sourceUrl ?? "")}>{sourceUrl ? "Edit" : "Use my own copy"}</button>}
        </div>
        {link === null ? sourceUrl && <div className="mt-1 break-all text-sm text-muted-foreground">{sourceUrl}</div> : (
          <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); save.mutate({ sourceUrl: link }); }}>
            <Input autoFocus aria-label="Source code link" placeholder="https://github.com/you/fanranked-leagues" value={link} onChange={(e) => setLink(e.target.value)} />
            <Button type="submit" disabled={save.isPending}>Save</Button>
            <Button type="button" variant="ghost" onClick={() => setLink(null)}>Cancel</Button>
          </form>
        )}
      </div>
      {save.isError && <Problem>{save.error.message}</Problem>}
    </div>
  );
}
