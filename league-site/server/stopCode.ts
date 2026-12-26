/**
 * The code the server stops with. A restore stops it so the host starts it again on the restored database, so that stop
 * is not a 0: Railway, and Fly's default too, start a server again only when it stopped with an error.
 */
export const stopCode = (reason: string, failed: boolean): number => (failed || reason === "restore" ? 1 : 0);
