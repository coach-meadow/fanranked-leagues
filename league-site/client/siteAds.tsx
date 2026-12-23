/** The league site's ads and Pro module, in place of client/src/lib/siteAds.ts: it has neither. */
import { createContext } from "react";

export type Plan = "year" | "month";

/** Takes whatever the league pages hand the real one. */
type Given = any;

export const NoAdsContext = createContext(true);
export const useShowAds = (..._given: Given[]) => false;
export const useAdSlotRescan = (..._given: Given[]) => {};
export const RaptiveAdSlot = (_props?: Given) => null;
export const GoProCta = (_props?: Given) => null;
export const BrandPro = (_props?: Given) => <></>;
export const PlanAmount = (_props?: Given) => <></>;
const NO_PLAN = { name: "", amount: "", unit: "" };
export const usePlans = () => ({ year: { ...NO_PLAN, checkout: "yearly" as const }, month: { ...NO_PLAN, checkout: "monthly" as const } });
export const useGoProCheckout = (..._given: Given[]) => ({ start: async (..._to: Given[]) => {}, busy: false });
