/**
 * The two-way player registry moved to shared/baseball/twoWayPlayers.ts
 * (Mock Draft Machine P1, Oct 2026) so the client-side mock draft can apply a
 * league's Ohtani rule to its board. Server code keeps importing from here.
 */
export * from "@shared/baseball/twoWayPlayers";
