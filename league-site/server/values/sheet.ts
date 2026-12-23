/** Player values from the spreadsheet the host last loaded (./sheetImport.ts), for the one season it was made for. */
import type { ValueSource } from "../../../shared/hosted/valueSource";
import { savedValues } from "./store";

/** The saved sheet's name in the store: a site has one. */
export const SHEET = "sheet";

export const sheetSource: ValueSource = {
  name: "Spreadsheet",
  async load({ season }) {
    const saved = await savedValues("sheet", SHEET);
    // Last year's dollars must not show under this year's label.
    return saved?.season === season ? saved.players : [];
  },
};
