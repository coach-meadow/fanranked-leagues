/**
 * The invite page's rules: a table per setup step in League Setup's
 * own frame (RowShell.tsx), each row the setting's name and this league's answer, and an info tip that opens on hover
 * or a tap with the longer words and a small picture (InviteRuleGraphic.tsx). The sections come built from
 * shared/hosted/inviteRules.ts on the server.
 */
import { useRef, useState, type PointerEvent } from "react";
import { Info } from "lucide-react";
import type { InviteRuleRow, InviteRuleSection } from "@shared/hosted/inviteRules";
import { SETTINGS_HELP } from "@shared/hosted/settingsHelp";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ROW_COLS, RowTableFrame } from "./RowShell";
import { InviteRuleGraphic } from "./InviteRuleGraphic";

export function InviteRules({ sections }: { sections: InviteRuleSection[] }) {
  return (
    <div className="grid gap-3" data-testid="invite-rules">
      {sections.map((sec) => (
        <RowTableFrame key={sec.key} head={sec.label} answers="This League">
          {sec.rows.map((row) => (
            <div key={row.key} className={`${ROW_COLS} items-start border-t border-border/70 px-3.5 py-2.5 text-[13.5px] leading-[1.35]`} data-rule={row.key}>
              <span className="font-semibold">{row.label}</span>
              <span className="col-start-1 row-start-2 text-muted-foreground [overflow-wrap:anywhere] md:col-start-2 md:row-start-1 md:text-foreground">{row.value}</span>
              <span className="col-start-2 row-span-2 row-start-1 flex justify-end self-center md:col-start-3 md:row-span-1 md:self-start">
                {(row.more || row.graphic || row.help) && <RuleTip row={row} />}
              </span>
            </div>
          ))}
        </RowTableFrame>
      ))}
    </div>
  );
}

/** Opens while a mouse rests on the button or the tip, and on a tap or click (a phone has no hover). */
function RuleTip({ row }: { row: InviteRuleRow }) {
  const [open, setOpen] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const enter = (e: PointerEvent) => { if (e.pointerType !== "mouse") return; window.clearTimeout(timer.current); setOpen(true); };
  const leave = (e: PointerEvent) => { if (e.pointerType !== "mouse") return; timer.current = window.setTimeout(() => setOpen(false), 150); };
  const help = row.help ? SETTINGS_HELP[row.help].help : null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`More on ${row.label}`} onPointerEnter={enter} onPointerLeave={leave} data-no-touch-target=""
          className={`relative inline-flex h-[22px] w-[22px] items-center justify-center rounded-full border transition-colors after:absolute after:-inset-2.5 after:content-[''] ${open ? "border-primary bg-primary/10 text-primary" : "border-border bg-background text-muted-foreground hover:border-primary hover:text-primary"}`}>
          <Info className="h-3 w-3" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" collisionPadding={12} onPointerEnter={enter} onPointerLeave={leave} onOpenAutoFocus={(e) => e.preventDefault()}
        className="w-[340px] max-w-[calc(100vw-24px)] rounded-[10px] bg-background p-3.5 text-[12.5px] leading-[1.45] shadow-lg">
        <div className="mb-2 font-display text-[19px] leading-none">{row.label}</div>
        {row.graphic && <div className="mb-2"><InviteRuleGraphic g={row.graphic} /></div>}
        {row.more && <p className="m-0">{row.more}</p>}
        {help && <p className={`m-0 text-muted-foreground ${row.more || row.graphic ? "mt-2" : ""}`}>{help}</p>}
      </PopoverContent>
    </Popover>
  );
}
