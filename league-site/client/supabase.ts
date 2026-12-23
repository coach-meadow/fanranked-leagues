/** Sign-in with this site's own Supabase project, or its own server, in place of client/src/lib/supabase.ts. */
import { AuthClient } from "@supabase/auth-js";
import { supabaseAuthOptions } from "@/lib/supabaseAuthOptions";
import { SITE } from "./siteFacts";

export const supabase = { auth: new AuthClient(supabaseAuthOptions(SITE.supabaseUrl ?? window.location.origin, SITE.supabaseKey)) };
