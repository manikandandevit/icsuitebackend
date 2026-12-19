import { sendSuccess } from "../../utils/ApiResponse.js";
import { agentWorkspaceService } from "./agentWorkspace.service.js";

export const agentWorkspaceController = {
  async overview(req, res) {
    sendSuccess(res, await agentWorkspaceService.getOverview(req.user, req.params.id));
  },

  async listRuns(req, res) {
    sendSuccess(res, await agentWorkspaceService.listRuns(req.user, req.params.id));
  },

  async run(req, res) {
    const run = await agentWorkspaceService.runAgent(req.user, req.params.id);
    sendSuccess(res, run, "Agent run completed", 201);
  },

  async resolveApproval(req, res) {
    const { id, runId, approvalId } = req.params;
    const run = await agentWorkspaceService.resolveRunApproval(req.user, id, runId, approvalId, req.body.decision);
    sendSuccess(res, run, req.body.decision === "approve" ? "Approved and done" : "Rejected");
  },

  async addRule(req, res) {
    const agent = await agentWorkspaceService.addAutomationRule(req.user, req.params.id, req.body);
    sendSuccess(res, agent, "Automation rule added", 201);
  },

  async toggleRule(req, res) {
    const agent = await agentWorkspaceService.toggleAutomationRule(
      req.user,
      req.params.id,
      req.params.ruleId
    );
    sendSuccess(res, agent, "Automation rule updated");
  },

  async deleteRule(req, res) {
    const agent = await agentWorkspaceService.deleteAutomationRule(
      req.user,
      req.params.id,
      req.params.ruleId
    );
    sendSuccess(res, agent, "Automation rule deleted");
  },
};
