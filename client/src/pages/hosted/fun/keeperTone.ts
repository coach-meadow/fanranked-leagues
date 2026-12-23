/** The color a keeper number wears for the tone the server gave it (shared/hosted/keeperOutlook.ts): green for a gain, red for a loss. */
export type KeeperTone = "pos" | "neg" | null | undefined;

/** Color alone; `even` is what a number with no tone wears. */
export const toneText = (tone: KeeperTone, even = "text-foreground") => (tone === "pos" ? "text-primary" : tone === "neg" ? "text-destructive" : even);

/** Bold and colored; a number with no tone stays as the line around it. */
export const toneBold = (tone: KeeperTone) => (tone === "pos" ? "font-bold text-primary" : tone === "neg" ? "font-bold text-destructive" : "");
