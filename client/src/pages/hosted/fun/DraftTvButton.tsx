/**
 * TV draft board link for the commissioner: open the read-only board in a new tab, or copy the
 * private link to open on the TV. The link comes from GET /api/hosted/drafts/:id/tv-link (commissioner only) and
 * is loaded up front, so both actions run inside the click (a popup blocker or the clipboard never sees a delay).
 * The Commissioner menu calls the hook where the menu mounts, not where its rows open, for that reason.
 */
import { useQuery } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";

/** The TV board link and its two actions, or null until the link has loaded (or when it cannot). `on` false (an
 *  auction, which has no TV board) asks for nothing. */
export function useDraftTvLink(draftId: string, on = true): { open: () => void; copy: () => Promise<void> } | null {
  const { toast } = useToast();
  const q = useQuery<{ path: string }>({ queryKey: [`/api/hosted/drafts/${draftId}/tv-link`], staleTime: Infinity, retry: false, enabled: on });
  const url = on && q.data?.path ? `${window.location.origin}${q.data.path}` : null;
  if (!url) return null;
  return {
    open: () => { window.open(url, "_blank", "noopener,noreferrer"); },
    copy: async () => {
      try {
        await navigator.clipboard.writeText(url);
        toast({ title: "TV link copied", description: "Open it on the TV. Anyone with the link can watch the board." });
      } catch {
        toast({ title: "Copy did not work", description: url });
      }
    },
  };
}
