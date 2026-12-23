/**
 * One on/off row: a Title Case label, a sentence-case line under it, and its shadcn Switch. The label toggles it too,
 * so the switch keeps its own size on a phone. Used by the league welcome sheet's alerts and the email settings
 * switches (My HQ and /email/preferences).
 */
import { useId } from "react";
import { Switch } from "@/components/ui/switch";

export function SwitchRow({ label, hint, checked, onChange, last, disabled, testId }: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  last?: boolean;
  disabled?: boolean;
  testId?: string;
}) {
  const id = useId();
  return (
    <div className={`flex min-h-[54px] items-center justify-between gap-4 py-2${last ? "" : " border-b border-border/60"}`}>
      <label htmlFor={id} className="min-w-0 cursor-pointer">
        <span className="block text-sm font-semibold">{label}</span>
        <span className="mt-0.5 block text-[12px] text-muted-foreground">{hint}</span>
      </label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} disabled={disabled} data-no-touch-target data-testid={testId} />
    </div>
  );
}
