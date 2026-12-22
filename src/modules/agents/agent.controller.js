import { sendSuccess } from "../../utils/ApiResponse.js";
import { auditLogService } from "../audit-logs/auditLog.service.js";
import { agentService } from "./agent.service.js";

// req.user = { id, typeofUser } from requireAuth
export const agentController = {
  async users(req, res) {
    sendSuccess(res, await agentService.listShareableUsers());
  },

  async list(req, res) {
    sendSuccess(res, await agentService.list(req.user));
  },

  async get(req, res) {
    sendSuccess(res, await agentService.get(req.user, req.params.id));
  },

  async approvals(req, res) {
    sendSuccess(res, await agentService.listForApproval(req.user));
  },

  async approve(req, res) {
    const { stage, reason } = req.body;
    const agent = await agentService.approve(req.user, req.params.id, stage, reason);
    await auditLogService.record({
      req,
      actorId: req.user.id,
      module: "INTELLIGENT_HUB",
      action: "Agent Approved",
      target: `${agent.name} (stage ${stage} of ${agent.approval.steps.length}): ${reason}`,
      status: "SUCCESS",
    });
    sendSuccess(res, agent, agent.approval.status === "approved" ? "Agent approved" : "Moved to the next approver");
  },

  async reject(req, res) {
    const { stage, reason } = req.body;
    const agent = await agentService.reject(req.user, req.params.id, stage, reason);
    await auditLogService.record({
      req,
      actorId: req.user.id,
      module: "INTELLIGENT_HUB",
      action: "Agent Rejected",
      target: `${agent.name} (stage ${stage} of ${agent.approval.steps.length}): ${reason}`,
      status: "SUCCESS",
    });
    sendSuccess(res, agent, "Agent rejected");
  },

  async tokenUsage(req, res) {
    sendSuccess(res, await agentService.tokenUsage(req.user, req.params.id));
  },

  async create(req, res) {
    const agent = await agentService.create(req.user, req.body);
    sendSuccess(res, agent, "Agent created", 201);
  },

  async update(req, res) {
    const agent = await agentService.update(req.user, req.params.id, req.body);
    sendSuccess(res, agent, "Agent updated");
  },

  async remove(req, res) {
    await agentService.remove(req.user, req.params.id);
    sendSuccess(res, null, "Agent deleted");
  },
};
