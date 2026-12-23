/** What the setup's steps are made of: the Free and Paid columns, their cards, and a form that shows its own refusal. */
import { useState, type FormEvent, type InputHTMLAttributes, type ReactNode, type Ref } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SetupOption } from "@shared/hosted/setupOptions";

export const linkClass = "font-semibold text-primary hover:underline";

const card = "flex gap-3 rounded-lg border bg-background px-3.5 py-3";
const picked = "border-primary ring-1 ring-inset ring-primary";
const Words = ({ o }: { o: SetupOption }) => (
  <span className="min-w-0 flex-1">
    <span className="flex justify-between gap-3">
      <span className="font-semibold">{o.url ? <a href={o.url} target="_blank" rel="noopener" className="underline underline-offset-4 hover:text-primary">{o.title}</a> : o.title}</span>
      <span className={`shrink-0 text-sm font-semibold ${o.price === "Free" ? "text-primary" : ""}`}>{o.price}</span>
    </span>
    <span className="block text-sm text-muted-foreground">{o.detail}</span>
  </span>
);

/** One of the options, to pick. */
export function Choice({ o, type = "radio", name, checked, disabled, onPick }: { o: SetupOption; type?: "radio" | "checkbox"; name: string; checked: boolean; disabled?: boolean; onPick: (on: boolean) => void }) {
  return (
    <label className={`${card} cursor-pointer has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring ${checked ? picked : "border-border"}`}>
      <input type={type} name={name} checked={checked} disabled={disabled} onChange={(e) => onPick(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-primary outline-none" />
      <Words o={{ ...o, url: undefined }} />
    </label>
  );
}
/** One of the options, to read. `inUse`: what the site has now. */
export const Fact = ({ o, inUse, children }: { o: SetupOption; inUse?: boolean; children?: ReactNode }) => (
  <div className={`${card} flex-wrap ${inUse ? picked : "border-border"}`}><Words o={o} />{inUse && <span className="sr-only">In use</span>}{children}</div>
);

/** The two columns' heads, once a step. On a phone each group says Free and Paid itself. */
export const Heads = () => (
  <div className="mt-4 hidden grid-cols-2 gap-x-5 font-semibold sm:grid" aria-hidden>
    {["Free", "Paid"].map((h) => <div key={h} className="border-b-2 border-foreground pb-2.5">{h}</div>)}
  </div>
);
export function Group({ title, options, children }: { title?: string; options: readonly SetupOption[]; children: (o: SetupOption) => ReactNode }) {
  return (
    <section className="pt-4" aria-label={title}>
      {title && <h3 className="pb-1 font-semibold">{title}</h3>}
      <div className="grid gap-x-5 gap-y-3 sm:grid-cols-2">
        {[false, true].map((paid) => {
          const side = options.filter((o) => o.paid === paid);
          return (
            <div key={String(paid)} className="grid content-start gap-2.5">
              <div className="text-sm font-semibold text-muted-foreground sm:sr-only">{paid ? "Paid" : "Free"}</div>
              {side.length ? side.map(children) : <p className="text-sm text-muted-foreground sm:py-3">Nothing to buy</p>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export const Rows = ({ rows }: { rows: readonly (readonly [string, ReactNode])[] }) => (
  <dl className="mt-4 border-t border-border">
    {rows.map(([name, value]) => <div key={name} className="flex flex-wrap justify-between gap-x-4 gap-y-1 border-b border-border py-3"><dt className="font-semibold">{name}</dt><dd className="min-w-0 break-words">{value}</dd></div>)}
  </dl>
);
export const Fields = ({ children }: { children: ReactNode }) => <div className="mt-4 max-w-[420px] space-y-4">{children}</div>;
export const FileField = ({ label, onFile, pick, ...input }: { label: string; onFile: (file: File | null) => void; pick?: Ref<HTMLInputElement> } & InputHTMLAttributes<HTMLInputElement>) => (
  <label className="block space-y-1.5 text-sm font-medium">
    <span className="block">{label}</span>
    <input ref={pick} type="file" onChange={(e) => onFile(e.target.files?.[0] ?? null)} {...input}
      className="block w-full text-sm file:mr-3 file:min-h-9 file:rounded-md file:border file:border-solid file:border-input file:bg-background file:px-3 file:text-sm file:font-medium file:text-foreground" />
  </label>
);
export const Problem = ({ children }: { children: ReactNode }) => <p role="alert" className="mt-3 text-sm text-destructive">{children}</p>;

/** A step's form. `send` throws what the host should read. `beside` sits next to the button. */
export function StepForm({ go, send, beside, blocked, children }: { go: string; send: () => Promise<unknown>; beside?: ReactNode; blocked?: boolean; children?: ReactNode }) {
  const { busy, error, run } = useWork();
  return (
    <form onSubmit={(e: FormEvent) => { e.preventDefault(); void run(send); }}>
      <fieldset disabled={busy} className="min-w-0">{children}</fieldset>
      {error && <Problem>{error}</Problem>}
      <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
        <Button type="submit" size="lg" className="min-h-11" disabled={busy || blocked}>{busy && <Loader2 className="animate-spin" />}{go}</Button>
        {beside}
      </div>
    </form>
  );
}
/** Work with a button of its own: whether it is running, and what went wrong. */
export function useWork() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await work(); } catch (e) { setError(e instanceof Error ? e.message : "Something went wrong. Try again."); } finally { setBusy(false); }
  };
  return { busy, error, run };
}
export const Waiting = ({ children }: { children: ReactNode }) => <p role="status" className="mt-4 flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{children}</p>;

/** Text to take elsewhere, with a Copy button. */
export function Copy({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return <Button type="button" size="sm" variant="outline" aria-label={label} onClick={() => void navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1_600); }, () => {})}>{copied ? "Copied" : "Copy"}</Button>;
}
