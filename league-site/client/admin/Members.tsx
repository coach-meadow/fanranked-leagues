/** Everyone with an account here, for the site's admins, and a one-time link for whoever forgot a password. */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import type { ResetLink, SiteMember } from "@shared/hosted/siteAccounts";
import { members, resetLinkFor } from "../accounts/api";

function LinkDialog({ member, link, onClose }: { member: SiteMember; link: ResetLink; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = () => void navigator.clipboard.writeText(link.url).then(() => setCopied(true), () => {});
  const until = new Date(link.expiresAt).toLocaleString("en-US", { weekday: "long", hour: "numeric", minute: "2-digit" });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Reset Link for {member.name}</DialogTitle>
          <DialogDescription>Send it only to them. It works once, until {until}.</DialogDescription>
        </DialogHeader>
        <div className="flex gap-2">
          <Input readOnly value={link.url} aria-label="Reset link" onFocus={(e) => e.target.select()} />
          <Button onClick={copy}>{copied ? <Check className="mr-2 h-4 w-4" /> : <Copy className="mr-2 h-4 w-4" />}{copied ? "Copied" : "Copy"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function Members() {
  const { toast } = useToast();
  const list = useQuery({ queryKey: ["/api/admin/members"], queryFn: members });
  const [shown, setShown] = useState<{ member: SiteMember; link: ResetLink } | null>(null);
  const make = useMutation({
    mutationFn: async (member: SiteMember) => ({ member, link: await resetLinkFor(member.id) }),
    onSuccess: setShown,
    onError: (e) => toast({ title: e.message, variant: "destructive" }),
  });
  if (list.isError) return <p className="text-sm text-destructive">{list.error.message}</p>;
  if (!list.data) return <Skeleton className="h-40 w-full" />;
  const reset = (m: SiteMember) => m.canReset && <Button size="sm" variant="outline" disabled={make.isPending} onClick={() => make.mutate(m)}>Reset password</Button>;
  const teams = (m: SiteMember) => m.teams.map((t) => <div key={`${t.league} ${t.team}`}>{t.team}<span className="text-muted-foreground">, {t.league}</span></div>);
  const email = (m: SiteMember) => <>{m.email}{m.admin && <span className="text-muted-foreground"> (Site Owner)</span>}</>;
  return (
    <>
      <table className="hidden w-full text-left text-sm sm:table">
        <thead><tr className="border-b border-border">{["Name", "Email", "Teams", ""].map((h) => <th key={h} className="py-2 pr-4 font-medium text-muted-foreground">{h}</th>)}</tr></thead>
        <tbody>{list.data.map((m) => (
          <tr key={m.id} className="border-b border-border align-top">
            <td className="whitespace-nowrap py-3 pr-4 font-medium">{m.name}</td>
            <td className="break-all py-3 pr-4">{email(m)}</td>
            <td className="py-3 pr-4">{teams(m)}</td>
            <td className="py-2 text-right">{reset(m)}</td>
          </tr>
        ))}</tbody>
      </table>
      <ul className="divide-y divide-border border-y border-border text-sm sm:hidden">{list.data.map((m) => (
        <li key={m.id} className="flex items-start justify-between gap-3 py-3">
          <div className="min-w-0"><div className="font-medium">{m.name}</div><div className="break-all">{email(m)}</div>{teams(m)}</div>
          <div className="shrink-0">{reset(m)}</div>
        </li>
      ))}</ul>
      {shown && <LinkDialog {...shown} onClose={() => setShown(null)} />}
    </>
  );
}
