/** The pages the league code does not bring along: where a visitor with no league lands, and not found. */
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { SITE_NAME } from "@/lib/siteName";
import { MY_LEAGUES_PATH } from "@shared/hosted/leagueLinks";
import { useCanStart } from "./hosts/canStart";
import { Page } from "./Page";

const DOORS = [
  { title: "Host a League", text: "Pick the format, the scoring and the draft, then invite your managers.", href: "/leagues/new", go: "Host a league" },
  { title: "Join a League", text: "See the leagues with an open team. If you have an invite link, open it instead.", href: "/leagues/market", go: "See open leagues" },
];

export function Landing() {
  const { may } = useCanStart();
  return (
    <Page title={SITE_NAME}>
      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        {DOORS.filter((d) => may || d.href !== "/leagues/new").map((d) => (
          <Card key={d.href}>
            <CardContent className="flex h-full flex-col items-start gap-3 pt-6">
              <h2 className="font-display text-2xl">{d.title}</h2>
              <p className="flex-1 text-sm text-muted-foreground">{d.text}</p>
              <Button asChild><Link href={d.href}>{d.go}</Link></Button>
            </CardContent>
          </Card>
        ))}
      </div>
    </Page>
  );
}

export function NotFound() {
  return (
    <Page title="Page Not Found">
      <p className="mt-3 text-muted-foreground">That page does not exist or has moved.</p>
      <Button asChild className="mt-6"><Link href={MY_LEAGUES_PATH}>Go to My Leagues</Link></Button>
    </Page>
  );
}
