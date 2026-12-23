/**
 * Credits FanRanked for the player values on a site that uses them. Under every page rather than beside each number:
 * dollars and ranks show on most league screens, and the draft room and the phone screens have no footer to put it in.
 */
import { useQuery } from "@tanstack/react-query";

export function ValuesCredit() {
  const { data } = useQuery<{ credit: { text: string; url: string } | null }>({ queryKey: ["/api/site/values-credit"] });
  if (!data?.credit) return null;
  return (
    <p className="border-t border-border bg-background px-4 py-3 text-center text-sm text-muted-foreground">
      <a href={data.credit.url} target="_blank" rel="noopener" className="underline hover:text-foreground">{data.credit.text}</a>
    </p>
  );
}
