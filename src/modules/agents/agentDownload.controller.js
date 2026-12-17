import { sendSuccess } from "../../utils/ApiResponse.js";
import { agentDownloadService } from "./agentDownload.service.js";

export const agentDownloadController = {
  async list(req, res) {
    sendSuccess(res, await agentDownloadService.list(req.user));
  },
  async record(req, res) {
    sendSuccess(res, await agentDownloadService.record(req.user, req.body), "Saved to Reports", 201);
  },
  async getReport(req, res) {
    sendSuccess(res, await agentDownloadService.getReport(req.user, req.params.downloadId));
  },
  async remove(req, res) {
    await agentDownloadService.remove(req.user, req.params.downloadId);
    sendSuccess(res, null, "Removed from Reports");
  },
};
