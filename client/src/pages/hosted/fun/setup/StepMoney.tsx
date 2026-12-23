/** The Money step's editor: the payout rows, a share of the pot for each place added. The over-100 message is the step's problem box's alone (W112); the editor shows the plain total. */
import { PayoutsEditor } from "../PayoutsEditor";
import { wizardPayoutChoices, wizardPayoutRows, WIZARD_PAYOUT_NOTE } from "./wizardState";
import type { StepPart } from "./stepParts";

export const moneyStep: StepPart<"money"> = {
  editors: {
    payouts: ({ s, set }) => <PayoutsEditor value={wizardPayoutRows(s)} choices={wizardPayoutChoices(s)} note={WIZARD_PAYOUT_NOTE} onChange={(payouts) => set({ adv: { ...(s.adv ?? {}), payouts } })} />,
  },
};
