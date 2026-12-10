import { sendSuccess } from "../../utils/ApiResponse.js";
import { auditLogService } from "./auditLog.service.js";

export const auditLogController = {
  async list(req, res) {
    const result = await auditLogService.list(req.query);
    sendSuccess(res, result);
  },

  async remove(req, res) {
    await auditLogService.remove(req.params.id);
    sendSuccess(res, null, "Audit log deleted successfully");
  },
};
