import { Router } from "express";
import { requireAuth, requirePermission } from "../../middlewares/auth.middleware.js";
import { auditLogController } from "./auditLog.controller.js";

const router = Router();

router.use(requireAuth);

router.get("/", requirePermission("audit_log", "view"), auditLogController.list);
router.delete("/:id", requirePermission("audit_log", "delete"), auditLogController.remove);

export default router;
