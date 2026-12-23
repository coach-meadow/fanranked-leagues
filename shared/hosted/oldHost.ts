import { siteName, onNameChange } from "../../league-site/identity";
/** The name of the host a league came from or is synced from, for every page that only says it. */
let PROVIDER_NAME: Record<string, string> = { espn: "ESPN", cbs: "CBS", rtsports: "RTSports", nfc: "NFBC", yahoo: "Yahoo", fantrax: "Fantrax", sleeper: "Sleeper", mfl: "MFL", fleaflicker: "Fleaflicker", ottoneu: "Ottoneu", fanranked: `${siteName()}` }; onNameChange(() => { PROVIDER_NAME = { espn: "ESPN", cbs: "CBS", rtsports: "RTSports", nfc: "NFBC", yahoo: "Yahoo", fantrax: "Fantrax", sleeper: "Sleeper", mfl: "MFL", fleaflicker: "Fleaflicker", ottoneu: "Ottoneu", fanranked: `${siteName()}` }; });
export const providerName = (p: string) => PROVIDER_NAME[p] ?? p;
