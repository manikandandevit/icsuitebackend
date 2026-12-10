import { sendSuccess } from "../../utils/ApiResponse.js";
import { permissionsService } from "./permissions.service.js";
import { auditLogService } from "../audit-logs/auditLog.service.js";

export const permissionsController = {
  async getModules(req, res) {
    sendSuccess(res, permissionsService.getModules());
  },

  async getByRoleId(req, res) {
    const data = await permissionsService.getByRoleId(req.params.roleId);
    sendSuccess(res, data);
  },

  async updateByRoleId(req, res) {
    const data = await permissionsService.updateByRoleId(
      req.params.roleId,
      req.body.permissions
    );
    const summary = data.modules
      .map((m) => {
        const p = data.permissions[m.key] || {};
        const enabled = ["view", "add", "edit", "delete"].filter((a) => p[a]);
        return `${m.label}: [${enabled.length ? enabled.join(", ") : "none"}]`;
      })
      .join("; ");
    await auditLogService.record({
      req,
      actorId: req.user.id,
      module: "PERMISSIONS",
      action: "Permissions Updated",
      target: `Role "${data.roleName}" -> ${summary}`,
      status: "SUCCESS",
    });
    sendSuccess(res, data, "Permissions updated successfully");
  },
};
