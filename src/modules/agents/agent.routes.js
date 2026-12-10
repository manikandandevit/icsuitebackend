import { Router } from "express";
import { requireAuth } from "../../middlewares/auth.middleware.js";
import { validate } from "../../middlewares/validate.middleware.js";
import { agentController } from "./agent.controller.js";
import { agentChatController } from "./agentChat.controller.js";
import { agentActionController } from "./agentAction.controller.js";
import {
  createAgentSchema,
  updateAgentSchema,
  renameChatSchema,
  sendMessageSchema,
  createActionSchema,
  completeActionSchema,
} from "./agent.validation.js";

const router = Router();

// Every signed-in user manages their own agents
router.use(requireAuth);

router.get("/", agentController.list);
// Must stay above "/:id"
router.get("/insights", agentChatController.insights);
router.get("/users", agentController.users);
router.get("/:id", agentController.get);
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

// Assigned actions / work items for one agent
router.get("/:id/actions/assignees", agentActionController.assignees);
router.get("/:id/actions", agentActionController.list);
router.post("/:id/actions", validate(createActionSchema), agentActionController.create);
router.patch("/:id/actions/:actionId/complete", validate(completeActionSchema), agentActionController.complete);
router.get("/:id/actions/:actionId/attachments/:fileName", agentActionController.downloadAttachment);
router.delete("/:id/actions/:actionId", agentActionController.remove);

export default router;
