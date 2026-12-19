import { Router } from "express";
import { requireAuth, requirePermission } from "../../middlewares/auth.middleware.js";
import { validate } from "../../middlewares/validate.middleware.js";
import { agentController } from "./agent.controller.js";
import { agentChatController } from "./agentChat.controller.js";
import { agentActionController } from "./agentAction.controller.js";
import { agentWorkspaceController } from "./agentWorkspace.controller.js";
import { agentReviewController } from "./agentReview.controller.js";
import { sendReviewSchema } from "./agentReview.service.js";
import { agentDownloadController } from "./agentDownload.controller.js";
import {
  createAgentSchema,
  updateAgentSchema,
  decideAgentSchema,
  renameChatSchema,
  sendMessageSchema,
  resolveApprovalSchema,
  createActionSchema,
  completeActionSchema,
  createAutomationRuleSchema,
  recordDownloadSchema,
} from "./agent.validation.js";

const router = Router();

// Every signed-in user manages their own agents
router.use(requireAuth);

router.get("/", agentController.list);
// Must stay above "/:id"
router.get("/insights", agentChatController.insights);
router.get("/users", agentController.users);
// Assigned work of all agents (Actions page)
router.get("/actions", requirePermission("actions", "view"), agentActionController.listAll);
// New agents waiting for their approvers (Approval & Governance page)
router.get("/approvals", requirePermission("approval_governance", "view"), agentController.approvals);
router.post("/:id/approve", requirePermission("approval_governance", "view"), validate(decideAgentSchema), agentController.approve);
router.post("/:id/reject", requirePermission("approval_governance", "reject"), validate(decideAgentSchema), agentController.reject);
// Questions and answers while an agent waits. The service checks who may read and send.
router.get("/:id/reviews", agentReviewController.list);
router.post("/:id/reviews", validate(sendReviewSchema), agentReviewController.send);
router.get("/:id/reviews/:reviewId/attachments/:attachmentId", agentReviewController.attachment);
// Files this user has downloaded (Reports page)
router.get("/downloads", requirePermission("reports", "view"), agentDownloadController.list);
router.post("/downloads", validate(recordDownloadSchema), agentDownloadController.record);
router.get("/downloads/:downloadId/report", requirePermission("reports", "download"), agentDownloadController.getReport);
router.delete("/downloads/:downloadId", requirePermission("reports", "delete"), agentDownloadController.remove);
router.get("/:id", agentController.get);
router.get("/:id/token-usage", requirePermission("settings_tokens", "view"), agentController.tokenUsage);
router.get("/:id/overview", agentWorkspaceController.overview);
router.post("/:id/run", agentWorkspaceController.run);
router.get("/:id/runs", agentWorkspaceController.listRuns);
router.post("/:id/runs/:runId/approvals/:approvalId", validate(resolveApprovalSchema), agentWorkspaceController.resolveApproval);
router.post("/:id/automation", validate(createAutomationRuleSchema), agentWorkspaceController.addRule);
router.patch("/:id/automation/:ruleId/toggle", agentWorkspaceController.toggleRule);
router.delete("/:id/automation/:ruleId", agentWorkspaceController.deleteRule);
router.post("/", validate(createAgentSchema), agentController.create);
router.put("/:id", validate(updateAgentSchema), agentController.update);
router.delete("/:id", agentController.remove);

// Chat history for one agent
router.get("/:id/chats", agentChatController.list);
router.post("/:id/chats", agentChatController.create);
router.get("/:id/chats/:chatId", agentChatController.get);
router.patch("/:id/chats/:chatId", validate(renameChatSchema), agentChatController.rename);
router.delete("/:id/chats/:chatId", agentChatController.remove);
router.post("/:id/chats/:chatId/messages", validate(sendMessageSchema), agentChatController.sendMessage);
router.post(
  "/:id/chats/:chatId/messages/:messageId/approval",
  validate(resolveApprovalSchema),
  agentChatController.resolveApproval
);

// Assigned actions / work items for one agent
router.get("/:id/actions/assignees", agentActionController.assignees);
router.get("/:id/actions", agentActionController.list);
router.post("/:id/actions", validate(createActionSchema), agentActionController.create);
router.patch("/:id/actions/:actionId/complete", validate(completeActionSchema), agentActionController.complete);
router.get("/:id/actions/:actionId/attachments/:fileName", agentActionController.downloadAttachment);
router.delete("/:id/actions/:actionId", agentActionController.remove);

export default router;
