import type { Express } from "express";
import { isAuthenticated } from "./middleware";
import { db } from "../db";
import { users } from "@shared/schema";
import { eq } from "drizzle-orm";
import { env } from "../config";

/** The sign-in options the website shows. Read by the sign-in dialogs only when one opens. */
export function authConfig(e: { WEB_APPLE_SIGNIN?: boolean } = env): { appleSignIn: boolean } {
  return { appleSignIn: e.WEB_APPLE_SIGNIN === true };
}

export function registerAuthRoutes(app: Express): void {
  console.log("[AUTH] Registering auth routes");

  // Health check route (no auth required) — for debugging
  app.get("/api/auth/health", (_req, res) => {
    res.json({ status: "ok", message: "Auth routes are registered" });
  });

  // Public, no auth. Read per request so the test can flip it.
  app.get("/api/auth/config", (_req, res) => {
    res.json(authConfig());
  });

  app.get("/api/auth/user", isAuthenticated, async (req: any, res) => {
    try {
      const userId = req.user.id;
      const [user] = await db.select().from(users).where(eq(users.id, userId));
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }
      res.json(user);
    } catch (error) {
      console.error("Error fetching user:", error);
      res.status(500).json({ error: "Failed to fetch user" });
    }
  });
}
