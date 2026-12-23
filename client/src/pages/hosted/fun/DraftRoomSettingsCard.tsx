/**
 * Draft Room Settings: The Pick Is In and
 * what the TV shows, with Show Last Pick Again; Picks Come From and Phone Picks where the draft takes picks from phones.
 * Each choice saves at once (POST /api/hosted/drafts/:id/room-settings). The rules and words are
 * shared/hosted/draftRoomSettings.ts;
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import {
  PHONE_PICK_CHOICES, REVEAL_CHOICES, SOURCE_CHOICES, revealNote, roomSettingsOf, tvShowChoices,
  type DraftRoomSettings, type DraftRoomSettingsBag,
} from "@shared/hosted/draftRoomSettings";

const SEG_ON = "border-[1.5px] border-[#1C3354] bg-[#1C3354] font-bold text-white dark:border-secondary dark:bg-secondary dark:text-secondary-foreground";
const SEG_OFF = "border-[1.5px] border-[#B6BFC9] bg-white font-semibold text-[#132339] hover:bg-[#F3F5F7] dark:border-border dark:bg-background dark:text-foreground dark:hover:bg-muted";
const FOCUS = "focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1C3354] focus-visible:ring-offset-1 dark:focus-visible:ring-foreground";

export interface DraftRoomSettingsCardProps {
  draftId: string;
  /** The draft's stored settings (its options bag's `room`). */
  bag: DraftRoomSettingsBag | null | undefined;
  /** Offer Picks Come From and Phone Picks (an offline snake draft: managers send picks from their phones). */
  phones: boolean;
  /** Offer Keepers among TV Shows. */
  keepers: boolean;
  /**
   * An auction held in the room: Picks Come From says whether managers bid from their phones (Phone Picks and TV Shows
   * have nothing to set there: a bid is never held for an OK, and the TV has one auction view).
   */
  auction?: boolean;
  /** Drawn as its own white card (beside the Commissioner's Screen) or bare inside a sheet. */
  card?: boolean;
}

function Seg<T extends string>({ label, choices, value, onPick, testId }: { label: string; choices: readonly (readonly [T, string])[]; value: T; onPick: (v: T) => void; testId: string }) {
  return (
    <div>
      <div className="mt-2.5 text-[13px] font-bold text-[#132339] dark:text-foreground">{label}</div>
      <div role="radiogroup" aria-label={label} className="mt-1 flex flex-wrap gap-1.5" data-testid={testId}>
        {choices.map(([k, text]) => (
          <button key={k} type="button" role="radio" aria-checked={value === k} onClick={() => onPick(k)}
            className={`rounded-md px-[11px] py-[7px] text-[13px] ${value === k ? SEG_ON : SEG_OFF} ${FOCUS}`}>{text}</button>
        ))}
      </div>
    </div>
  );
}

export function DraftRoomSettingsCard({ draftId, bag, phones, keepers, auction = false, card = true }: DraftRoomSettingsCardProps) {
  const qc = useQueryClient();
  const { toast } = useToast();
  // The choice shows at once; the draft's own read brings the saved settings back.
  const [local, setLocal] = useState<Partial<DraftRoomSettings>>({});
  const s = { ...roomSettingsOf(bag), ...local };
  const save = async (patch: Partial<DraftRoomSettings>) => {
    setLocal((l) => ({ ...l, ...patch }));
    try {
      await apiRequest("POST", `/api/hosted/drafts/${draftId}/room-settings`, patch);
      void qc.invalidateQueries({ queryKey: [`/api/hosted/drafts/${draftId}`] });
    } catch (e) {
      setLocal((l) => { const next = { ...l }; for (const k of Object.keys(patch)) delete (next as Record<string, unknown>)[k]; return next; });
      toast({ title: "Not saved", description: errMsg(e), variant: "destructive" });
    }
  };
  const replay = async () => {
    try { await apiRequest("POST", `/api/hosted/drafts/${draftId}/room-replay`, {}); toast({ title: "The TV shows the last pick again" }); }
    catch (e) { toast({ title: "Not done", description: errMsg(e), variant: "destructive" }); }
  };
  return (
    <div className={card ? "rounded-[10px] border border-[#D5DBE2] bg-white px-4 py-3.5 text-[13px] text-[#132339] dark:border-border dark:bg-card dark:text-foreground" : "text-[13px] text-[#132339] dark:text-foreground"} data-testid="room-settings">
      {card && <div className="font-display text-[22px] leading-none">Draft Room Settings</div>}
      {(phones || auction) && <Seg label="Picks Come From" choices={SOURCE_CHOICES} value={s.source} onPick={(v) => void save({ source: v })} testId="room-source" />}
      {phones && !auction && s.source === "phones" && <Seg label="Phone Picks" choices={PHONE_PICK_CHOICES} value={s.phonePicks} onPick={(v) => void save({ phonePicks: v })} testId="room-phone-picks" />}
      <Seg label="The Pick Is In (Optional)" choices={REVEAL_CHOICES} value={s.reveal} onPick={(v) => void save({ reveal: v })} testId="room-reveal" />
      <div className="mt-1 text-[12px] text-[#5C6F8A] dark:text-muted-foreground">{revealNote(s.reveal)}</div>
      {!auction && <Seg label="TV Shows" choices={tvShowChoices(keepers)} value={s.tv} onPick={(v) => void save({ tv: v })} testId="room-tv" />}
      <div className="mt-2 flex flex-wrap gap-1.5">
        <button type="button" onClick={() => void replay()} className={`rounded-md px-[11px] py-[7px] text-[13px] ${SEG_OFF} ${FOCUS}`} data-testid="room-replay">{auction ? "Show Last Sale Again" : "Show Last Pick Again"}</button>
      </div>
    </div>
  );
}
