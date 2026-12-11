import { sendSuccess } from "../../utils/ApiResponse.js";
import { agentChatService, chatInsights } from "./agentChat.service.js";

export const agentChatController = {
  async insights(req, res) {
    sendSuccess(res, await chatInsights(req.user.id, String(req.query.tz || "UTC")));
  },
  async list(req, res) {
    sendSuccess(res, await agentChatService.list(req.user, req.params.id));
  },
  async create(req, res) {
    sendSuccess(res, await agentChatService.create(req.user, req.params.id), "Chat created", 201);
  },
  async get(req, res) {
    sendSuccess(res, await agentChatService.get(req.user, req.params.id, req.params.chatId));
  },
  async rename(req, res) {
    sendSuccess(res, await agentChatService.rename(req.user, req.params.id, req.params.chatId, req.body.title), "Chat renamed");
  },
  async remove(req, res) {
    await agentChatService.remove(req.user, req.params.id, req.params.chatId);
    sendSuccess(res, null, "Chat deleted");
  },
  async sendMessage(req, res) {
    sendSuccess(res, await agentChatService.sendMessage(req.user, req.params.id, req.params.chatId, req.body.text));
  },

  async resolveApproval(req, res) {
    sendSuccess(
      res,
      await agentChatService.resolveApproval(
        req.user,
        req.params.id,
        req.params.chatId,
        req.params.messageId,
        req.body.decision
      )
    );
  },
};
