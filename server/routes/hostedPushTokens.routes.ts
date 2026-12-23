/** The phones a member's notices go to (task C8): register and unregister a push token. */
import { Router } from "express";
import { db } from "../db";
import { isAuthenticated } from "../auth/middleware";
import { replyFailed } from "./hostedMember";

const router = Router();

router.post("/api/hosted/push/register", isAuthenticated, async (req: any, res) => {
  try {
    const { registerPushToken } = await import("../hosted/pushChannel");
    const token = String(req.body?.token ?? "").trim();
    if (!token) return res.status(400).json({ error: "token required" });
    res.json(await registerPushToken(db as any, req.user.id, String(req.body?.platform ?? "ios"), token));
  } catch (err) { replyFailed(res, err, "[hosted] push register error:", "Failed to register device"); }
});

router.delete("/api/hosted/push/register", isAuthenticated, async (req: any, res) => {
  try {
    const { unregisterPushToken } = await import("../hosted/pushChannel");
    const token = String(req.body?.token ?? "").trim();
    if (!token) return res.status(400).json({ error: "token required" });
    res.json(await unregisterPushToken(db as any, req.user.id, token));
  } catch (err) { replyFailed(res, err, "[hosted] push unregister error:", "Failed to unregister device"); }
});

export default router;
