/**
 * The keeper confirm. In a league that keeps a set number of players, the first
 * start of its draft is also the keeper cut. The server holds every such start (Start Now, Run Automated Draft, the
 * first result of an offline draft, a start time on or before the keeper deadline) with a 409 that carries the numbers
 * and the words (shared/hosted/draftStartGuard.ts); this dialog shows them. The first button leaves the request unsent;
 * the second sends it again with confirmKeeperCut. The server decides when to ask and what it says.
 */
import { useState } from "react";
import * as AlertDialogPrimitive from "@radix-ui/react-alert-dialog";
import { errCode, errMsg } from "@/lib/errMsg";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { KEEPER_CUT_CONFIRM, type KeeperCutWarning } from "@shared/hosted/draftStartGuard";

/** The warning a held start carries, or null for any other error. */
export function keeperCutWarningOf(e: unknown): KeeperCutWarning | null {
  if (errCode(e) !== KEEPER_CUT_CONFIRM) return null;
  try {
    const d = JSON.parse(String((e as { bodyText?: unknown })?.bodyText ?? "")).detail;
    return d && typeof d.title === "string" && typeof d.body === "string" && typeof d.go === "string" && typeof d.keep === "string" ? { note: "", ...d } as KeeperCutWarning : null;
  } catch { return null; }
}

/** A request body with the confirm added once the commissioner has agreed. */
export const withKeeperConfirm = <T extends object>(body: T, confirm: boolean): T => (confirm ? { ...body, confirmKeeperCut: true } : body);

const BTN = "min-h-12 rounded-[10px] px-3 py-2 text-[14px] font-semibold disabled:opacity-60";

/** The dialog's face, from the warning's words. `Title` and `Body` take the dialog's own title and description elements. */
export function KeeperCutFace({ w, busy, onKeep, onGo, Title = "h2", Body = "p" }: { w: KeeperCutWarning; busy: boolean; onKeep: () => void; onGo: () => void; Title?: any; Body?: any }) {
  return (
    <>
      <Title className="text-[19px] font-bold leading-[1.3]">{w.title}</Title>
      <Body className="mt-2.5 text-[14px] leading-[1.55] text-foreground/85">{w.body}</Body>
      {w.note && <p className="mt-2.5 text-[13px] leading-normal text-muted-foreground">{w.note}</p>}
      <div className="mt-5 grid grid-cols-2 gap-2.5">
        <button type="button" onClick={onKeep} disabled={busy} className={`${BTN} border border-border bg-background text-foreground`} data-testid="keeper-cut-keep">{w.keep}</button>
        <button type="button" onClick={onGo} disabled={busy} className={`${BTN} border-0 bg-destructive text-destructive-foreground`} data-testid="keeper-cut-go">{w.go}</button>
      </div>
    </>
  );
}

/**
 * A request the server may hold for the keeper confirm. `run(send)` calls `send(false)`; a held request opens the
 * dialog, the first button drops it and the second calls `send(true)` (the caller adds confirmKeeperCut with
 * withKeeperConfirm). Any other error goes to `onError`, or is thrown again when `rethrow` is set, so a caller that
 * sits inside another hold (the Grand Prize warning's) lets that one see it. Render `dialog` once beside the control.
 */
export function useKeeperCutHold(onError: (e: unknown) => void) {
  const [held, setHeld] = useState<{ warning: KeeperCutWarning; send: (confirm: boolean) => Promise<void> } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (send: (confirm: boolean) => Promise<void>, opts: { rethrow?: boolean } = {}) => {
    setBusy(true);
    try { await send(false); } catch (e) {
      const warning = keeperCutWarningOf(e);
      if (warning) setHeld({ warning, send });
      else if (opts.rethrow) throw e;
      else onError(e);
    } finally { setBusy(false); }
  };
  const go = async () => {
    if (!held) return;
    setBusy(true);
    try { await held.send(true); setHeld(null); } catch (e) { setHeld(null); onError(e); } finally { setBusy(false); }
  };
  const dialog = (
    <AlertDialogPrimitive.Root open={!!held} onOpenChange={(open) => { if (!open) setHeld(null); }}>
      <AlertDialogPrimitive.Portal>
        <AlertDialogPrimitive.Overlay className="fixed inset-0 z-[70] bg-slate-900/55" />
        <AlertDialogPrimitive.Content className="fixed left-1/2 top-1/2 z-[70] w-[calc(100%-32px)] max-w-[470px] -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-background p-6 shadow-[0_24px_64px_rgba(15,23,42,0.35)]" data-testid="keeper-cut-confirm">
          {held && <KeeperCutFace w={held.warning} busy={busy} onKeep={() => setHeld(null)} onGo={() => { void go(); }} Title={AlertDialogPrimitive.Title} Body={AlertDialogPrimitive.Description} />}
        </AlertDialogPrimitive.Content>
      </AlertDialogPrimitive.Portal>
    </AlertDialogPrimitive.Root>
  );
  return { run, busy, held: !!held, dialog };
}

/**
 * A commissioner's POST the keeper confirm may hold, for the draft room's tools (Start Now, Run Automated Draft, an
 * offline draft's results): it sends the request, says `ok` or the refusal in a toast as the room's other actions do,
 * and hands the answer to `onDone`. A held request waits in the dialog; `onDone` runs once it is confirmed and through.
 * Answers whether the request went through on this call.
 */
export function useKeeperCutPost() {
  const { toast } = useToast();
  const hold = useKeeperCutHold((e) => toast({ title: "Not done", description: errMsg(e), variant: "destructive" }));
  const post = async (path: string, body: object, ok: string | undefined, onDone?: (out: any) => void): Promise<boolean> => {
    let done = false;
    await hold.run(async (confirm) => {
      const res = await apiRequest("POST", path, withKeeperConfirm(body, confirm));
      const out = await res.json();
      if (ok) toast({ title: ok });
      done = true;
      onDone?.(out);
    });
    return done;
  };
  return { post, busy: hold.busy, dialog: hold.dialog };
}
