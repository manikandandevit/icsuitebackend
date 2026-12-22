import { Router } from "express";
import { requireAuth, requirePermission } from "../../middlewares/auth.middleware.js";
import { validate } from "../../middlewares/validate.middleware.js";
import { sendSuccess } from "../../utils/ApiResponse.js";
import { auditLogService } from "../audit-logs/auditLog.service.js";
import { lifecycleStageService } from "./lifecycleStage.service.js";
import { createStageSchema, updateStageSchema } from "./lifecycleStage.validation.js";

const router = Router();

router.use(requireAuth);

const audit = (req, action, stage) =>
  auditLogService.record({ req, actorId: req.user.id, module: "PERMISSIONS", action, target: `${stage.order}. ${stage.name}`, status: "SUCCESS" });

router.get("/", requirePermission("teams_permission", "view"), async (req, res) => {
  sendSuccess(res, await lifecycleStageService.list());
});

router.post("/", requirePermission("teams_permission", "add"), validate(createStageSchema), async (req, res) => {
  const stage = await lifecycleStageService.create(req.body);
  await audit(req, "Lifecycle Stage Added", stage);
  sendSuccess(res, stage, "Stage added", 201);
});

router.patch("/:id", requirePermission("teams_permission", "edit"), validate(updateStageSchema), async (req, res) => {
  const stage = await lifecycleStageService.update(req.params.id, req.body);
  await audit(req, "Lifecycle Stage Updated", stage);
  sendSuccess(res, stage, "Stage saved");
});

router.delete("/:id", requirePermission("teams_permission", "delete"), async (req, res) => {
  const stage = await lifecycleStageService.remove(req.params.id);
  await audit(req, "Lifecycle Stage Deleted", stage);
  sendSuccess(res, stage, "Stage deleted");
});

export default router;
