/** A signed-in member's new password, from the account menu. */
import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { changePassword } from "./api";
import { AccountForm, Field, NewPassword } from "./fields";

export function ChangePassword({ onClose }: { onClose: () => void }) {
  const { toast } = useToast();
  const [current, setCurrent] = useState(""), [password, setPassword] = useState("");
  const send = async () => {
    await changePassword(current, password);
    toast({ title: "Password changed" });
    onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-sm" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>Change Password</DialogTitle></DialogHeader>
        <AccountForm go="Change password" send={send}>
          <Field label="Current Password" type="password" autoComplete="current-password" value={current} onValue={setCurrent} />
          <NewPassword label="New Password" value={password} onValue={setPassword} />
        </AccountForm>
      </DialogContent>
    </Dialog>
  );
}
