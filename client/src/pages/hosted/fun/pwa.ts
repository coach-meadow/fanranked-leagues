/**
 * PWA plumbing for the leagues shell (hardening plan 4.2): the service worker, the install
 * prompt and the push subscription. Every function is safe to call in a browser that has none
 * of it; the settings screen asks before it offers.
 */
let installEvent: any = null;
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e: any) => { e.preventDefault(); installEvent = e; });
}

export function registerLeaguesSw(): void {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
}

export function canInstall(): boolean { return !!installEvent; }

export async function promptInstall(): Promise<boolean> {
  const e = installEvent;
  if (!e) return false;
  installEvent = null;
  e.prompt();
  const r = await e.userChoice.catch(() => null);
  return r?.outcome === "accepted";
}

export function pushSupported(): boolean {
  return typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

function toKey(b64: string): Uint8Array {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  registerLeaguesSw();
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

export async function subscribePush(publicKey: string): Promise<PushSubscription> {
  registerLeaguesSw();
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error("Notifications are blocked for this site in the browser settings.");
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(publicKey) as unknown as BufferSource });
}

export async function unsubscribePush(): Promise<string | null> {
  const s = await currentSubscription();
  if (s) await s.unsubscribe();
  return s?.endpoint ?? null;
}
