/** The sign-in popup, in place of client/src/components/auth/SignInPopup.tsx: where the sign-in page can't be used. */
import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SignInForm } from "./SignInForm";

export function SignInPopup({ open, onClose }: { open: boolean; onClose: (signedIn?: boolean) => void }) {
  const [making, setMaking] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-sm" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{making ? "Create Account" : "Sign In"}</DialogTitle></DialogHeader>
        <SignInForm from={window.location.pathname + window.location.search} making={making} onMaking={setMaking} onSignedIn={() => onClose(true)} />
      </DialogContent>
    </Dialog>
  );
}
