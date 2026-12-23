/** The two account pages: signing in, and choosing a new password from a one-time link. */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useParams } from "wouter";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/hooks/use-auth";
import { flowForSignupPage, leaveWelcome, SIGNUP_PATH, type SignupFlow } from "@/lib/signupFlow";
import { inviteOf } from "@shared/hosted/siteInvites";
import { Page } from "../Page";
import { resetOwner, resetPassword } from "./api";
import { AccountForm, NewPassword } from "./fields";
import { SignInForm } from "./SignInForm";

const FormCard = ({ children }: { children: React.ReactNode }) => <Card className="mt-6 max-w-sm"><CardContent className="pt-6">{children}</CardContent></Card>;

/**
 * The league pages' buttons send the visitor here, and lib/signupFlow.ts keeps the page to go back to: an invited
 * person lands on their invite again, signed in, and the join they pressed finishes.
 */
export function SignIn() {
  const { user, isLoading } = useAuth();
  const [path, navigate] = useLocation();
  const [making, setMaking] = useState(path === SIGNUP_PATH);
  const [flow, setFlow] = useState<SignupFlow | null>(null);
  useEffect(() => setFlow(flowForSignupPage(new URLSearchParams(window.location.search).get("next"))), []);
  useEffect(() => { if (flow && user) leaveWelcome(flow, navigate); }, [flow, user, navigate]);
  const invited = flow !== null && inviteOf(flow.next) !== null;
  return (
    <Page title={making && invited ? "Create Account" : "Sign In"}>
      {flow && !isLoading && !user && <FormCard><SignInForm from={flow.next} making={making} onMaking={setMaking} /></FormCard>}
    </Page>
  );
}

export function ResetPassword() {
  const { token = "" } = useParams<{ token: string }>();
  const [, navigate] = useLocation();
  const [password, setPassword] = useState("");
  const owner = useQuery({ queryKey: ["reset-link", token], queryFn: () => resetOwner(token), retry: false, staleTime: Infinity });
  const send = async () => {
    await resetPassword(token, password);
    // The front door: their leagues, or the setup for an owner who has just chosen a password.
    navigate("/", { replace: true });
  };
  return (
    <Page title="New Password" noIndex>
      {owner.isLoading && <Skeleton className="mt-6 h-48 max-w-sm" />}
      {owner.isError && <p className="mt-3 text-muted-foreground">{owner.error.message}</p>}
      {owner.data && (
        <FormCard>
          <AccountForm go="Save and sign in" send={send}>
            <p className="break-words text-sm text-muted-foreground">{owner.data.email}</p>
            {/* For the browser's password manager, which saves the two together. */}
            <input type="email" autoComplete="username" value={owner.data.email} readOnly hidden />
            <NewPassword label="New Password" value={password} onValue={setPassword} />
          </AccountForm>
        </FormCard>
      )}
    </Page>
  );
}
