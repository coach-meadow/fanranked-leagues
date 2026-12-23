/**
 * Email the League composer: one form for Commissioner Tools and the desktop Members table's sheet.
 * Posts to /fun/message, which sends each distinct member one email and a league chat post; five per day.
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { errMsg } from "@/lib/errMsg";
import { useToolToast } from "./ToolLine";
import { apiRequest } from "@/lib/queryClient";
import { invalidateLeague } from "./leagueKeys";
import { BigButton, SmallButton } from "./AppShell";

const inputCls = "h-9 w-full rounded-md border border-border bg-background px-2.5 text-[13px] outline-none focus:border-primary";
const areaCls = "min-h-[84px] w-full rounded-md border border-border bg-background px-2.5 py-2 text-[13px] outline-none focus:border-primary";

export function EmailLeagueForm({ leagueId, members, onSent, compact = false, emailOff = false }: { leagueId: string; /** Distinct managers the email reaches. */ members: number; onSent?: () => void; /** Phone: the big button. */ compact?: boolean; /** League Emails Off is on (settings.membership.emailOff). */ emailOff?: boolean }) {
  const { toast } = useToolToast();
  const qc = useQueryClient();
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const Btn = compact ? BigButton : SmallButton;
  const send = async () => {
    setBusy(true);
    try {
      await apiRequest("POST", `/api/hosted/leagues/${leagueId}/fun/message`, { subject, body });
      invalidateLeague(qc, leagueId);
      toast({ title: "Message sent" });
      setSubject(""); setBody("");
      onSent?.();
    } catch (e: any) { toast({ title: "Not done", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return (
    <>
      {emailOff && <div className="mb-2 text-[12px] text-muted-foreground">League Emails Off is on. This message still goes by email; every other league email stays off.</div>}
      <input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={120} placeholder="Subject" aria-label="Subject" className={inputCls} />
      <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={4000} placeholder="Message" aria-label="Message" className={`${areaCls} mt-2`} />
      <div className="mt-2 flex justify-end"><Btn disabled={!subject.trim() || !body.trim() || busy} onClick={send}>Send to {members} {members === 1 ? "member" : "members"}</Btn></div>
    </>
  );
}
