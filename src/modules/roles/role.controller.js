import { sendSuccess } from "../../utils/ApiResponse.js";
import { roleService } from "./role.service.js";
import { auditLogService } from "../audit-logs/auditLog.service.js";

export const roleController = {
  async list(req, res) {
    const result = await roleService.list(req.query);
    sendSuccess(res, result);
  },

  async create(req, res) {
    const role = await roleService.create(req.body);
    await auditLogService.record({
      req,
      actorId: req.user.id,
      module: "ROLES",
      action: "Role Created",
      target: `Created role "${role.name}" (${role.isActive ? "Active" : "Inactive"})`,
      status: "SUCCESS",
    });
    sendSuccess(res, role, "Role created successfully", 201);
  },

  async update(req, res) {
    const role = await roleService.update(req.params.id, req.body);
    const changes = [];
    if (req.body.name !== undefined) changes.push(`name -> ${role.name}`);
    if (req.body.isActive !== undefined) changes.push(`status -> ${role.isActive ? "Active" : "Inactive"}`);
    await auditLogService.record({
      req,
      actorId: req.user.id,
      module: "ROLES",
      action: "Role Updated",
      target: `Updated role "${role.name}"${changes.length ? ` (${changes.join(", ")})` : ""}`,
      status: "SUCCESS",
    });
    sendSuccess(res, role, "Role updated successfully");
  },

  async remove(req, res) {
    const deleted = await roleService.remove(req.params.id);
    await auditLogService.record({
      req,
      actorId: req.user.id,
      module: "ROLES",
      action: "Role Deleted",
      target: `Deleted role "${deleted.name}"`,
      status: "SUCCESS",
    });
    sendSuccess(res, null, "Role deleted successfully");
  },
};
