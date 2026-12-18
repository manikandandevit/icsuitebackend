import { sendSuccess } from "../../utils/ApiResponse.js";
import { auditLogService } from "../audit-logs/auditLog.service.js";
import { agentReviewService } from "./agentReview.service.js";

export const agentReviewController = {
  async list(req, res) {
    sendSuccess(res, await agentReviewService.list(req.user, req.params.id));
  },

  async send(req, res) {
    const { type, agentName } = await agentReviewService.send(req.user, req.params.id, req.body);
    await auditLogService.record({
      req,
      actorId: req.user.id,
      module: "INTELLIGENT_HUB",
      action: type === "question" ? "Agent Review Question" : "Agent Review Answer",
      target: agentName,
      status: "SUCCESS",
    });
    sendSuccess(res, await agentReviewService.list(req.user, req.params.id), type === "question" ? "Question sent" : "Answer sent", 201);
  },

  async attachment(req, res) {
    const { reviewId, attachmentId, id } = req.params;
    const file = await agentReviewService.getAttachment(req.user, id, reviewId, attachmentId);
    res.set({
      "Content-Type": file.mimeType,
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      "X-Content-Type-Options": "nosniff",
    });
    res.send(file.data);
  },
};
