import { sendSuccess } from "../../utils/ApiResponse.js";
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
