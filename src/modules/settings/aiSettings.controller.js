import { sendSuccess } from "../../utils/ApiResponse.js";
import { auditLogService } from "../audit-logs/auditLog.service.js";
import { aiSettingsService } from "./aiSettings.service.js";

export const aiSettingsController = {
  async getAiSettings(req, res) {
    const data = await aiSettingsService.getPublicSettings();
    sendSuccess(res, data);
  },

  async updateAiSettings(req, res) {
    const data = await aiSettingsService.updateSettings(req.user.id, req.body || {});
    await auditLogService.record({
      req,
      actorId: req.user.id,
      module: "SETTINGS",
      action: "AI Settings Updated",
      target: `${data.provider} / ${data.model}`,
      status: "SUCCESS",
    });
    sendSuccess(res, data, "AI settings saved successfully");
  },
};
