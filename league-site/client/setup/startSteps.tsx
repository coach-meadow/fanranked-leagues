/** The first steps: the site's address, its one-time code, its database and the owner's account. */
import { useEffect, useState } from "react";
import { signIn } from "../accounts/api";
import { Field, NewPassword } from "../accounts/fields";
import { SITE } from "../siteFacts";
import { OWN_SERVER, SETUP_OPTIONS } from "@shared/hosted/setupOptions";
import { buildDatabase, makeOwner, restore, sendCode } from "./api";
import { Fact, Fields, FileField, Group, Heads, linkClass, Problem, StepForm, useWork, Waiting } from "./parts";
import type { StepProps } from "./Setup";

/** The server is running already, so these say what it could run on. Only its address can be told from here. */
export function Online() {
  const host = window.location.hostname;
  // On their own server the database and sign-in came with the site, and only the address is left to choose.
  if (!SITE.supabaseUrl) return <div className="mt-4 grid gap-2.5 sm:max-w-md">{OWN_SERVER.map((o) => <Fact key={o.id} o={o} inUse={o.id === "own-server" || /\.[a-z]+$/i.test(host)} />)}</div>;
  const mine = /\.(onrender\.com|railway\.app)$/.test(host) ? "address-free" : /\.[a-z]+$/i.test(host) ? "domain" : null;
  return (
    <>
      <Heads />
      <Group title="Server" options={SETUP_OPTIONS.server}>{(o) => <Fact key={o.id} o={o} />}</Group>
      <Group title="Database and Sign-In" options={SETUP_OPTIONS.database}>{(o) => <Fact key={o.id} o={o} />}</Group>
      <Group title="Web Address" options={SETUP_OPTIONS.address}>{(o) => <Fact key={o.id} o={o} inUse={o.id === mine} />}</Group>
    </>
  );
}

export function Yours({ next, onCode }: StepProps & { onCode: (code: string) => void }) {
  const [code, setCode] = useState("");
  const { busy, error, run } = useWork();
  const check = async (typed: string) => { await sendCode(typed); onCode(typed.trim()); await next("yours"); };
  // The link in the server's log brings the code with it. It is behind a #, so it is never sent as part of an address.
  // Opened in a tab that is on this page already, it changes only the #, so that is listened for too.
  useEffect(() => {
    const take = () => {
      const brought = /^#code=([\w-]+)$/.exec(window.location.hash)?.[1];
      if (!brought) return;
      window.history.replaceState(null, "", "/setup");
      void run(() => check(brought));
    };
    take();
    window.addEventListener("hashchange", take);
    return () => window.removeEventListener("hashchange", take);
  }, []);
  if (busy) return <Waiting>Checking your code.</Waiting>;
  return (
    <StepForm go="Check code" send={() => check(code)}>
      {error && <Problem>{error}</Problem>}
      <p className="mt-2">{SITE.supabaseUrl ? "Enter the one-time code from your server's settings or log." : <>Enter the one-time code from the site's log: <code className="whitespace-nowrap">docker compose logs site</code></>}</p>
      <Fields><Field label="One-Time Code" autoComplete="off" spellCheck={false} value={code} onValue={setCode} /></Fields>
    </StepForm>
  );
}

export function Database({ step, next }: StepProps) {
  const [backup, setBackup] = useState(false);
  const [file, setFile] = useState<File | null>(null), [password, setPassword] = useState("");
  const [working, setWorking] = useState(false);
  const putBack = async () => {
    if (!file) throw new Error("Choose your backup file.");
    setWorking(true);
    try {
      await signIn(await restore(file, password), password);
      // The name, color and logo came with the backup.
      window.location.reload();
    } finally { setWorking(false); }
  };
  const other = <button type="button" className={linkClass} onClick={() => setBackup(!backup)}>{backup ? "Start empty instead" : "Restore a backup"}</button>;
  if (backup) return (
    <StepForm key="backup" go="Restore backup" send={putBack} beside={!working && other}>
      <Fields>
        <FileField label="Backup File" required onFile={setFile} />
        <NewPassword label="New Password" value={password} onValue={setPassword} />
      </Fields>
      {working && <Waiting>Restoring your site. Keep this page open.</Waiting>}
    </StepForm>
  );
  return (
    <StepForm key="new" go={step.done ? "Next" : "Build database"} beside={!working && other}
      send={async () => { if (!step.done) { setWorking(true); try { await buildDatabase(); } finally { setWorking(false); } } await next("database"); }}>
      {working && <Waiting>Building your database. This takes about a minute.</Waiting>}
    </StepForm>
  );
}

export function SignIn({ step, next }: StepProps) {
  const [name, setName] = useState(""), [email, setEmail] = useState(""), [password, setPassword] = useState("");
  return (
    <StepForm go={step.done ? "Next" : "Create account"} send={async () => {
      if (!step.done) { await makeOwner({ name, email, password }); await signIn(email, password); }
      await next("signIn");
    }}>
      {!step.done && (
        <Fields>
          <Field label="Your Name" autoComplete="name" maxLength={60} value={name} onValue={setName} />
          <Field label="Your Email" type="email" autoComplete="email" value={email} onValue={setEmail} />
          <NewPassword value={password} onValue={setPassword} />
        </Fields>
      )}
      <Heads />
      <Group title="When Someone Forgets a Password" options={SETUP_OPTIONS.resets}>{(o) => <Fact key={o.id} o={o} inUse={o.paid === SITE.email} />}</Group>
    </StepForm>
  );
}
