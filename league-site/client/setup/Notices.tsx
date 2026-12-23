/** How members hear about things: browser alerts, which are always on, and Discord and email with the host's own keys. */
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { usePushDevice } from "@/pages/hosted/fun/PushSettings";
import { SETUP_OPTIONS } from "@shared/hosted/setupOptions";
import type { SiteNotices } from "@shared/hosted/siteSetup";
import { Field } from "../accounts/fields";
import { siteChanged } from "../siteFacts";
import { dropDiscord, dropEmail, finishStep, readNotices, saveDiscord, saveEmail, testAlert } from "./api";
import { Choice, Copy, Fact, Fields, Group, Heads, linkClass, Problem, Rows, StepForm, useWork } from "./parts";
import type { StepProps } from "./Setup";

export function Notices(props: StepProps) {
  const { data, error } = useQuery({ queryKey: ["setup", "notices"], queryFn: readNotices, staleTime: 0, gcTime: 0 });
  if (error) return <Problem>{error.message}</Problem>;
  return data ? <NoticesForm first={data} {...props} /> : null;
}

/** Turning alerts on in the browser this page is open in, and trying one. */
function TryAlerts() {
  const push = usePushDevice();
  const [sent, setSent] = useState(false);
  const { busy, error, run } = useWork();
  if (!push.enabled || !push.supported || push.on === null) return null;
  return (
    <div className="w-full text-sm">
      {push.on
        ? <button type="button" className={linkClass} disabled={busy} onClick={() => void run(async () => { await testAlert(); setSent(true); })}>{sent ? "Sent. Send another" : "Send a test"}</button>
        : <button type="button" className={linkClass} disabled={push.busy} onClick={() => void push.flip(true)}>Turn on in this browser</button>}
      {error && <Problem>{error}</Problem>}
    </div>
  );
}

const secret = { type: "password", autoComplete: "off", spellCheck: false } as const;

function NoticesForm({ first, next }: StepProps & { first: SiteNotices }) {
  const client = useQueryClient();
  const [now, setNow] = useState(first);
  /** The league pages offer only the ways that are on. */
  const emailIs = (on: boolean) => { siteChanged({ email: on }); void client.invalidateQueries({ queryKey: ["/api/hosted/push/config"] }); };
  const [want, setWant] = useState({ discord: first.discord.on, email: first.email.on });
  /** Asked to change keys that are saved already. */
  const [change, setChange] = useState({ discord: false, email: false });
  const [discord, setDiscord] = useState({ clientId: "", clientSecret: "", botToken: "", publicKey: "" });
  const [email, setEmail] = useState({ apiKey: "", from: "" });
  const [told, setTold] = useState<{ appName: string; todo: string[] } | null>(null);
  const [testedTo, setTestedTo] = useState<string | null>(null);
  const discordForm = want.discord && !now.discord.onHost && (!now.discord.on || change.discord);
  const emailForm = want.email && !now.email.onHost && (!now.email.on || change.email);

  const save = async () => {
    let stay = false;
    if (discordForm) {
      const saved = await saveDiscord(discord);
      setNow(saved); setTold(saved); setChange((c) => ({ ...c, discord: false })); setDiscord({ clientId: "", clientSecret: "", botToken: "", publicKey: "" });
      // There is always something left to do in Discord: at least adding the bot to a server.
      stay = true;
    } else if (!want.discord && now.discord.on) { setNow(await dropDiscord()); setTold(null); }
    if (emailForm) {
      const saved = await saveEmail(email);
      setNow(saved); emailIs(true); setTestedTo(saved.testedTo); setChange((c) => ({ ...c, email: false })); setEmail({ apiKey: "", from: "" });
      stay = true;
    } else if (!want.email && now.email.on) { setNow(await dropEmail()); emailIs(false); setTestedTo(null); }
    await finishStep("notices");
    if (!stay) await next("notices");
  };
  const onHost = <span className="text-muted-foreground">Set on your server</span>;
  return (
    <StepForm go="Save and continue" send={save}>
      <Heads />
      <Group options={SETUP_OPTIONS.notices}>{(o) => o.id === "alerts"
        ? <Fact key={o.id} o={o} inUse><TryAlerts /></Fact>
        : <Choice key={o.id} o={o} type="checkbox" name={o.id} checked={want[o.id as "discord"]} disabled={now[o.id as "discord"].onHost} onPick={(on) => setWant((w) => ({ ...w, [o.id]: on }))} />}</Group>

      {want.discord && (
        <section aria-label="Discord" className="mt-6">
          <h3 className="font-semibold">Discord</h3>
          {now.discord.on && !discordForm && (
            <>
              <Rows rows={[
                ["Bot", told?.appName ?? (now.discord.connected ? "Connected" : "Saved")],
                ["Add It to Your Server", now.discord.inviteUrl ? <a className={linkClass} href={now.discord.inviteUrl} target="_blank" rel="noopener">Open Discord</a> : "Ready"],
                ["Keys", now.discord.onHost ? onHost : <button type="button" className={linkClass} onClick={() => setChange((c) => ({ ...c, discord: true }))}>Change</button>],
              ]} />
              {told && told.todo.length > 0 && <><h4 className="mt-4 font-semibold">Left to Do in Discord</h4><ul className="mt-2 list-disc space-y-2 break-words pl-5 text-sm">{told.todo.map((t) => <li key={t}>{t}</li>)}</ul></>}
            </>
          )}
          {discordForm && (
            <>
              <Rows rows={[
                ["Where to Make a Bot", <a className={linkClass} href="https://discord.com/developers/applications" target="_blank" rel="noopener">Discord's developer page</a>],
                ["Redirect Address", <span className="flex flex-wrap items-center gap-3"><span className="break-all">{now.discord.redirectUrl}</span><Copy text={now.discord.redirectUrl} label="Copy the redirect address" /></span>],
              ]} />
              <Fields>
                <Field label="Application ID" autoComplete="off" inputMode="numeric" value={discord.clientId} onValue={(clientId) => setDiscord((d) => ({ ...d, clientId }))} />
                <Field label="Client Secret" {...secret} value={discord.clientSecret} onValue={(clientSecret) => setDiscord((d) => ({ ...d, clientSecret }))} />
                <Field label="Bot Token" {...secret} value={discord.botToken} onValue={(botToken) => setDiscord((d) => ({ ...d, botToken }))} />
                <Field label="Public Key (Optional)" autoComplete="off" spellCheck={false} required={false} value={discord.publicKey} onValue={(publicKey) => setDiscord((d) => ({ ...d, publicKey }))} />
              </Fields>
            </>
          )}
        </section>
      )}
      {want.email && (
        <section aria-label="Email" className="mt-6">
          <h3 className="font-semibold">Email</h3>
          {now.email.on && !emailForm && <Rows rows={[
            ["From", now.email.from ?? ""],
            ...(testedTo ? [["Test Email", `Sent to ${testedTo}`] as const] : []),
            ["Keys", now.email.onHost ? onHost : <button type="button" className={linkClass} onClick={() => setChange((c) => ({ ...c, email: true }))}>Change</button>],
          ]} />}
          {emailForm && (
            <Fields>
              <Field label="Resend Key" {...secret} placeholder="re_" value={email.apiKey} onValue={(apiKey) => setEmail((e) => ({ ...e, apiKey }))} />
              <Field label="From Address" autoComplete="off" placeholder="league@yourdomain.com" value={email.from} onValue={(from) => setEmail((e) => ({ ...e, from }))} />
            </Fields>
          )}
        </section>
      )}
    </StepForm>
  );
}
