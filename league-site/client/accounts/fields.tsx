/** What the account forms share: a labeled box, and a form that shows its own progress and refusal. */
import { useId, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PASSWORD_MIN } from "@shared/hosted/siteSetup";

export function Field({ label, value, onValue, note, ...input }: { label: string; value: string; onValue: (v: string) => void; note?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} required value={value} onChange={(e) => onValue(e.target.value)} aria-describedby={note ? `${id}-note` : undefined} {...input} />
      {note && <p id={`${id}-note`} className="text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

export const NewPassword = ({ label = "Password", value, onValue }: { label?: string; value: string; onValue: (v: string) => void }) => (
  <Field label={label} type="password" autoComplete="new-password" minLength={PASSWORD_MIN} value={value} onValue={onValue} note={`At least ${PASSWORD_MIN} characters.`} />
);

export function AccountForm({ go, send, children }: { go: string; send: () => Promise<void>; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try { await send(); }
    catch (err) { setError(err instanceof Error ? err.message : "Something went wrong. Try again."); }
    finally { setBusy(false); }
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-4">
      {children}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" className="w-full" disabled={busy}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{go}</Button>
    </form>
  );
}
