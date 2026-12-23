/**
 * The (i) beside a line or a settings group: a 20px circle you can see, a
 * 44px area you can hit, and a tap opens the title and the words in the navy popover. The popover sits in its own
 * HostedRoot so it wears the kit's tokens wherever Radix portals it.
 */
import type { ReactNode } from "react";
import * as PopoverPrimitive from "@radix-ui/react-popover";
import { HostedRoot } from "./HostedKit";

/** `children`: more under the words (a legend, the Dynasty ledger's year boxes). */
export function InfoTap({ title, text, label, children }: { title: string; text: string; label?: string; children?: ReactNode }) {
  return (
    <PopoverPrimitive.Root>
      <PopoverPrimitive.Trigger asChild>
        <button type="button" className="hp-ii" aria-label={label ?? `About ${title}`}>i</button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content side="bottom" align="center" sideOffset={8} collisionPadding={12} className="hp-ipop-wrap">
          <HostedRoot className="hp-ipop">
            <b>{title}</b>
            <p>{text}</p>
            {children}
          </HostedRoot>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
