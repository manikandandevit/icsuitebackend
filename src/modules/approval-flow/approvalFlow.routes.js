import { Router } from "express";
import { requireAnyPermission, requireAuth, requirePermission } from "../../middlewares/auth.middleware.js";
import { validate } from "../../middlewares/validate.middleware.js";
import { sendSuccess } from "../../utils/ApiResponse.js";
import { auditLogService } from "../audit-logs/auditLog.service.js";
import { approvalFlowService, updateApprovalFlowSchema } from "./approvalFlow.service.js";

const router = Router();

router.use(requireAuth);

router.get("/", requireAnyPermission(["teams_permission", "approval_governance"], "view"), async (req, res) => {
  sendSuccess(res, await approvalFlowService.get());
});

router.get("/people", requirePermission("teams_permission", "view"), async (req, res) => {
  sendSuccess(res, await approvalFlowService.people());
});

router.put("/", requirePermission("teams_permission", "edit"), validate(updateApprovalFlowSchema), async (req, res) => {
  const data = await approvalFlowService.update(req.user.id, req.body);
  await auditLogService.record({
    req,
    actorId: req.user.id,
    module: "PERMISSIONS",
    action: "Approvers Flow Updated",
    target: data.approvers.map((a) => a.userName).join(" -> "),
    status: "SUCCESS",
  });
  sendSuccess(res, data, "Approvers flow saved");
});

export default router;
