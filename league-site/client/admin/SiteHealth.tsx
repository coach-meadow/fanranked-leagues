/** How the site is doing, for its admins: what works, how much of each plan is used, a backup to download, and its setup. */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import type { SiteBackupLink, SiteHealth as Health, SiteUsage } from "@shared/hosted/siteHealth";
import { SETUP_STEPS, type SetupView } from "@shared/hosted/siteSetup";
import { ask } from "../ask";
import { DailyCount } from "../setup/DailyCount";
import { canOpen } from "../setup/rules";
import { VersionRows } from "./VersionRows";
import { statusRows, usageText, whenText } from "./healthWords";

const Section = ({ title, wide, children }: { title: string; wide?: boolean; children: React.ReactNode }) => (
  <section className={wide ? "md:col-span-2" : undefined}><h2 className="mb-3 font-display text-2xl text-foreground">{title}</h2>{children}</section>
);
const rows = "divide-y divide-border border-y border-border text-[15px]";

function DownloadBackup() {
  const cache = useQueryClient();
  const [started, setStarted] = useState(false);
  const make = useMutation({
    mutationFn: () => ask<SiteBackupLink>("POST", "/api/admin/site-backup"),
    onSuccess: ({ url }) => {
      // Not opened as a page: a link that fails must not take the visitor away from this one.
      Object.assign(document.createElement("a"), { href: url, download: "" }).click();
      setStarted(true);
      // The site notes the date once the whole file is out.
      setTimeout(() => void cache.invalidateQueries({ queryKey: ["/api/admin/site-health"] }), 5_000);
    },
  });
  return (
    <div className="mt-6">
      <Button size="lg" disabled={make.isPending} onClick={() => { setStarted(false); make.mutate(); }}>{make.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Download backup</Button>
      {started && <p className="mt-2 text-sm text-muted-foreground">Your browser is saving the file. It holds everyone's emails, so keep it private.</p>}
      {make.isError && <p role="alert" className="mt-2 text-sm text-destructive">{make.error.message}</p>}
    </div>
  );
}

function Limit({ label, usage }: { label: string; usage: SiteUsage }) {
  return (
    <li className="py-3">
      <div className="flex justify-between gap-4"><span className="font-semibold">{label}</span><span>{usageText(usage)}</span></div>
      {usage.limit !== null && <Progress aria-label={label} className="mt-2 h-2.5" value={Math.min(100, (100 * usage.used) / usage.limit)} />}
    </li>
  );
}

export function SiteHealth() {
  const health = useQuery({ queryKey: ["/api/admin/site-health"], queryFn: () => ask<Health>("GET", "/api/admin/site-health"), refetchInterval: 60_000 });
  const values = useQuery({ queryKey: ["/api/admin/values"], queryFn: () => ask<{ problem: string | null }>("GET", "/api/admin/values") });
  const setup = useQuery({ queryKey: ["/api/setup"], queryFn: () => ask<SetupView>("GET", "/api/setup") });
  const h = health.data;
  if (!h) return health.isError ? <p role="alert" className="mt-6 text-destructive">{health.error.message}</p> : <Skeleton className="mt-6 h-96 w-full" />;
  return (
    <div className="mt-8 grid gap-x-11 gap-y-9 md:grid-cols-2">
      <Section title="Status">
        <dl className={rows}>{statusRows(h, values.data).map((r) => (
          <div key={r.label} className="py-3">
            <div className="flex justify-between gap-4"><dt className="font-semibold">{r.label}</dt><dd className="text-right">{r.value}</dd></div>
            {r.note && <dd className="mt-1 break-words text-sm text-muted-foreground">{r.note}</dd>}
          </div>
        ))}</dl>
        <DownloadBackup />
      </Section>
      <Section title="Plan Limits">
        <ul className={rows}>
          <Limit label="Database Size" usage={h.database.size} />
          <Limit label="Server Memory" usage={h.memory} />
          <Limit label="Traffic This Month" usage={h.traffic} />
        </ul>
        <h2 className="mb-3 mt-9 font-display text-2xl text-foreground">Version</h2>
        <VersionRows version={h.version} className={rows} />
        <DailyCount on={h.dailyCount} className="border-b border-border py-3 text-[15px]" />
      </Section>
      {h.failedJobs.length > 0 && (
        <Section title="Failed Jobs" wide>
          <ul className={rows}>{h.failedJobs.map((j) => (
            <li key={j.job} className="py-3">
              <div className="flex justify-between gap-4"><span className="font-semibold">{j.job}</span><span className="shrink-0">{whenText(j.at, "")}</span></div>
              {j.error && <p className="mt-1 break-words text-sm text-muted-foreground">{j.error}</p>}
            </li>
          ))}</ul>
        </Section>
      )}
      <Section title="Setup" wide>
        <ul className={rows}>{(setup.data?.steps ?? []).map((s) => (
          <li key={s.id} className="flex flex-wrap items-baseline gap-x-4 py-3.5">
            <span className="mr-auto font-semibold">{SETUP_STEPS.find((t) => t.id === s.id)?.title}</span>
            <span className="order-last w-full break-words text-sm text-muted-foreground sm:order-none sm:w-auto">{s.result ?? "Not done"}</span>
            {canOpen(s.id, setup.data!) && <Link href={`/setup?step=${s.id}`} className="font-semibold text-primary hover:underline">{s.done && s.id !== "online" ? "Edit" : "Open"}</Link>}
          </li>
        ))}</ul>
      </Section>
    </div>
  );
}
