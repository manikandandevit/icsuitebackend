import { Router } from "express";
import { requireAuth } from "../../middlewares/auth.middleware.js";
import { validate } from "../../middlewares/validate.middleware.js";
import { agentController } from "./agent.controller.js";
import { agentChatController } from "./agentChat.controller.js";
import { agentActionController } from "./agentAction.controller.js";
import { agentWorkspaceController } from "./agentWorkspace.controller.js";
import { agentDownloadController } from "./agentDownload.controller.js";
import {
  createAgentSchema,
  updateAgentSchema,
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
// Files this user has downloaded (Reports page)
router.get("/downloads", agentDownloadController.list);
router.post("/downloads", validate(recordDownloadSchema), agentDownloadController.record);
router.get("/downloads/:downloadId/report", agentDownloadController.getReport);
router.delete("/downloads/:downloadId", agentDownloadController.remove);
router.get("/:id", agentController.get);
router.get("/:id/overview", agentWorkspaceController.overview);
router.post("/:id/run", agentWorkspaceController.run);
router.get("/:id/runs", agentWorkspaceController.listRuns);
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
