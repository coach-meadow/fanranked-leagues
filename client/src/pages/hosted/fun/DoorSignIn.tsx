/**
 * The signed-out line of an import door on /leagues/new (Yahoo, Fantrax, another host, Copy a League I Run): what
 * signing in shows, and a Sign In button that opens the house sign-in (SignInDialog; ACQ-4, Nov 1 2026). The sign-in
 * page returns to the same door (?start= in the URL), signed in, and the door shows its list.
 */
import { useState } from "react";
import { SignInDialog } from "@/components/auth/SignInDialog";
import { DeskButton } from "./DesktopShell";
import { BigButton } from "./AppShell";

export function DoorSignIn({ line, desktop }: { line: string; desktop: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[13px] text-muted-foreground">{line}</span>
      {desktop ? <DeskButton h={36} variant="outline" onClick={() => setOpen(true)}>Sign In</DeskButton> : <BigButton variant="outline" onClick={() => setOpen(true)}>Sign In</BigButton>}
      <SignInDialog open={open} onClose={() => setOpen(false)} />
    </div>
  );
}
