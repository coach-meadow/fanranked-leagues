export function getAdminEmails(): string[] {
  return (process.env.ADMIN_EMAILS || "").split(",").map(e => e.trim().toLowerCase()).filter(e => e.length > 0);
}

/** True when the email is on the ADMIN_EMAILS allowlist (the list requireAdmin reads). */
export const isAdminEmail = (email: string | null | undefined): boolean =>
  !!email && getAdminEmails().includes(email.toLowerCase());

export const requireAdmin =(req: any, res: any, next: any) => {
  if (!req.user) {
    return res.status(401).json({ error: "Authentication required" });
  }

  const adminEmails = getAdminEmails();

  // Fail-closed: if ADMIN_EMAILS is not configured, deny all admin access
  if (adminEmails.length === 0) {
    console.warn("ADMIN_EMAILS environment variable not configured - admin access denied");
    return res.status(403).json({ error: "Admin access not configured. Set ADMIN_EMAILS environment variable." });
  }

  const userEmail = req.user?.email?.toLowerCase();
  if (!userEmail || !adminEmails.includes(userEmail)) {
    return res.status(403).json({ error: "Admin access required" });
  }

  next();
};
