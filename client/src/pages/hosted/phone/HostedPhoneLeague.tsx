/**
 * Hosted Leagues on Phones: the league page an admin with the hosted switch on sees below 768px (FunLeague.tsx mounts it
 * in place of DynastyPhone only when useHostedPhoneLook says so). It is today's season shell (DynastyPhone: every hook,
 * read and screen of today's page) drawn inside the new phone shell (shell/HostedShell.tsx); the slices replace
 * today's screens one by one through the screen registry (screens/registry.ts).
 */
import "./styles";
import { DynastyPhone } from "../fun/DynastyLeague";
import { HOSTED_LOOK, HostedUrlContext } from "./shell/HostedShell";
import { HostedLookContext, type HostedLookValue } from "./hostedLookContext";
import { HOSTED_SCREENS } from "./screens/registry";

const LOOK_VALUE: HostedLookValue = { screens: HOSTED_SCREENS };

/** The registry's context wraps DynastyPhone whole: today's player card (PlayerCardProvider) draws outside the shell's
 *  frame, and it still has to find the registered card with useHostedLook(). */
export function HostedPhoneLeague({ meta, urlId }: { meta: any; urlId: string }) {
  return (
    <HostedLookContext.Provider value={LOOK_VALUE}>
      <HostedUrlContext.Provider value={urlId}>
        <DynastyPhone meta={meta} look={HOSTED_LOOK} />
      </HostedUrlContext.Provider>
    </HostedLookContext.Provider>
  );
}
