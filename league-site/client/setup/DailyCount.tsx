/** The one thing the site tells FanRanked by itself, and its switch: beside the end of setup, and in Site Health. */
import { useState } from "react";
import { Switch } from "@/components/ui/switch";
import { DAILY_COUNT_TITLE } from "@shared/hosted/valuesApi";
import { ask } from "../ask";
import { Problem, useWork } from "./parts";

export function DailyCount({ on, className }: { on: boolean; className?: string }) {
  const [sends, setSends] = useState(on);
  const save = useWork();
  const change = (next: boolean) => save.run(async () => { await ask("PUT", "/api/admin/daily-count", { on: next }); setSends(next); });
  return (
    <div className={className}>
      <label className="flex items-center justify-between gap-4">
        <span>
          <span className="block font-semibold">{DAILY_COUNT_TITLE}</span>
          <span className="block text-sm text-muted-foreground">Sends this site's version and its number of leagues and teams. No names or emails.</span>
        </span>
        <Switch checked={sends} disabled={save.busy} onCheckedChange={(next) => void change(next)} />
      </label>
      {save.error && <Problem>{save.error}</Problem>}
    </div>
  );
}
