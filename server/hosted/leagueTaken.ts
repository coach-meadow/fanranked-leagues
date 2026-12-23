/**
 * Runs when a member creates, joins or claims a team in a hosted league, for whatever the site does with that beyond
 * the league itself. FanRanked counts it for its paid ads (server/routes/index.ts plugs that in); a league site plugs
 * in nothing. Never awaited, and it must not throw.
 */
import type { Request } from "express";

type LeagueTakenHook = (req: Request, userId: string) => void;

let hook: LeagueTakenHook | null = null;

export function setLeagueTaken(fn: LeagueTakenHook | null): void { hook = fn; }

export function leagueTaken(req: Request, userId: string): void { hook?.(req, userId); }
