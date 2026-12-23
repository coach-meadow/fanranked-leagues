/** Push on this device (hardening plan 4.2): the switch My Team's Push card and the hosted phone's Notifications share. */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { errMsg } from "@/lib/errMsg";
import { pushSupported, currentSubscription, subscribePush, unsubscribePush } from "./pwa";

const NOTICE_WAYS = { queryKey: ["/api/hosted/push/config"], staleTime: 600_000 };
type NoticeWays = { enabled: boolean; publicKey: string | null; email?: boolean };

/** Whether this site sends email at all. True until it says otherwise; FanRanked always does. */
export function useSiteEmails(): boolean {
  return useQuery<NoticeWays>(NOTICE_WAYS).data?.email !== false;
}

/** Push on this device: whether the site can push (its keys are set), whether this browser can, whether it is on, and
 *  the switch that subscribes or unsubscribes it (My Team's Push card, and the hosted phone's Notifications). */
export function usePushDevice() {
  const { toast } = useToast();
  const cfg = useQuery<NoticeWays>(NOTICE_WAYS);
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!pushSupported()) { setOn(false); return; }
    currentSubscription().then((s) => setOn(!!s)).catch(() => setOn(false));
  }, []);
  const flip = async (next: boolean) => {
    setBusy(true);
    try {
      if (next) {
        const sub = await subscribePush(cfg.data!.publicKey!);
        await apiRequest("POST", "/api/hosted/push/subscribe", { subscription: sub.toJSON() });
        setOn(true); toast({ title: "Push is on for this device" });
      } else {
        const endpoint = await unsubscribePush();
        if (endpoint) await apiRequest("DELETE", "/api/hosted/push/subscribe", { endpoint });
        setOn(false); toast({ title: "Push is off for this device" });
      }
    } catch (e) { toast({ title: "Push not changed", description: errMsg(e), variant: "destructive" }); }
    finally { setBusy(false); }
  };
  return { enabled: !!cfg.data?.enabled, supported: pushSupported(), on, busy, flip };
}
