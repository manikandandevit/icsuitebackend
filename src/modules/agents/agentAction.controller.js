import { sendSuccess } from "../../utils/ApiResponse.js";
import { auditLogService } from "../audit-logs/auditLog.service.js";
import { agentActionService } from "./agentAction.service.js";

export const agentActionController = {
  async assignees(req, res) {
    const users = await agentActionService.listAssignees(req.user, req.params.id);
    sendSuccess(res, users);
  },

  async list(req, res) {
    const actions = await agentActionService.list(req.user, req.params.id);
    sendSuccess(res, actions);
  },

  async listAll(req, res) {
    sendSuccess(res, await agentActionService.listAll(req.user));
  },

  async create(req, res) {
    const { action, agentName, assigneeName } = await agentActionService.create(
      req.user,
      req.params.id,
      req.body
    );
    await auditLogService.record({
      req,
      actorId: req.user.id,
      module: "INTELLIGENT_HUB",
      action: "Work Assigned",
      target: `${action.title} -> ${assigneeName} (${agentName})`,
      status: "SUCCESS",
    });
    sendSuccess(res, action, "Work assigned successfully", 201);
  },

  async complete(req, res) {
    const action = await agentActionService.complete(
      req.user,
      req.params.id,
      req.params.actionId,
      req.body
    );
    await auditLogService.record({
      req,
      actorId: req.user.id,
      module: "INTELLIGENT_HUB",
      action: "Work Completed",
      target: action.title,
      status: "SUCCESS",
    });
    sendSuccess(res, action, "Action marked as completed");
  },

  async downloadAttachment(req, res) {
    const { attachment, buffer } = await agentActionService.getAttachment(
      req.user,
      req.params.id,
      req.params.actionId,
      req.params.fileName
    );
    res.setHeader("Content-Type", attachment.mimeType || "application/octet-stream");
    res.setHeader(
      "Content-Disposition",
      `inline; filename="${encodeURIComponent(attachment.originalName)}"`
    );
    res.send(buffer);
  },

  async remove(req, res) {
    const title = await agentActionService.remove(
      req.user,
      req.params.id,
      req.params.actionId
    );
    await auditLogService.record({
      req,
      actorId: req.user.id,
      module: "INTELLIGENT_HUB",
      action: "Work Deleted",
      target: title,
      status: "SUCCESS",
    });
    sendSuccess(res, null, "Action deleted");
  },
};
