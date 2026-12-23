/** Signing in with an email and password, or making an account for someone who came by an invite. */
import { useState } from "react";
import { inviteOf } from "@shared/hosted/siteInvites";
import { SITE } from "../siteFacts";
import { forgotPassword, signIn, signUp } from "./api";
import { AccountForm, Field, NewPassword } from "./fields";

const swap = "font-medium text-primary hover:underline";

/** Asks for a reset link by email. The answer says nothing about whether the address has an account. */
function ForgotPassword({ email, onEmail, onBack }: { email: string; onEmail: (email: string) => void; onBack: () => void }) {
  const [asked, setAsked] = useState(false);
  const back = <p className="mt-5 text-sm"><button type="button" className={swap} onClick={onBack}>Back to sign in</button></p>;
  if (asked) return <><p role="status" className="break-words text-sm">If {email.trim()} has an account here, a link to choose a new password is on its way. It works for an hour.</p>{back}</>;
  return (
    <>
      <AccountForm go="Email me a link" send={async () => { await forgotPassword(email); setAsked(true); }}>
        <Field label="Email" type="email" autoComplete="email" value={email} onValue={onEmail} />
      </AccountForm>
      {back}
    </>
  );
}

/** `from`: the page the visitor came from. When it is an invite they may make an account, and `making` says they are. */
export function SignInForm({ from, making: asked, onMaking, onSignedIn }: { from: string; making: boolean; onMaking: (making: boolean) => void; onSignedIn?: () => void }) {
  const invited = inviteOf(from) !== null;
  const making = asked && invited;
  const [name, setName] = useState(""), [email, setEmail] = useState(""), [password, setPassword] = useState("");
  const [forgot, setForgot] = useState(false);
  const send = async () => {
    await (making ? signUp({ name, email, password, invite: from }) : signIn(email, password));
    onSignedIn?.();
  };
  if (forgot) return <ForgotPassword email={email} onEmail={setEmail} onBack={() => setForgot(false)} />;
  return (
    <>
      {/* Keyed, so a refusal from one form does not follow to the other. */}
      <AccountForm key={String(making)} go={making ? "Create account" : "Sign in"} send={send}>
        {making && <Field label="Name" autoComplete="name" maxLength={60} value={name} onValue={setName} />}
        <Field label="Email" type="email" autoComplete="email" value={email} onValue={setEmail} />
        {making ? <NewPassword value={password} onValue={setPassword} /> : <Field label="Password" type="password" autoComplete="current-password" value={password} onValue={setPassword} />}
      </AccountForm>
      <div className="mt-5 space-y-2 text-sm text-muted-foreground">
        {!making && (SITE.email ? <p><button type="button" className={swap} onClick={() => setForgot(true)}>Forgot your password?</button></p> : <p>Forgot your password? Ask the person who runs this site.</p>)}
        {making ? <p>Have an account? <button type="button" className={swap} onClick={() => onMaking(false)}>Sign in</button></p>
          : invited ? <p>New here? <button type="button" className={swap} onClick={() => onMaking(true)}>Create an account</button></p>
          : <p>New here? Open the invite link your commissioner sent you.</p>}
      </div>
    </>
  );
}
