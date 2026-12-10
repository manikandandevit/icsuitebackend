import { sendSuccess } from "../../utils/ApiResponse.js";
import { teamsService } from "./teams.service.js";
import { auditLogService } from "../audit-logs/auditLog.service.js";

export const teamsController = {
  async list(req, res) {
    const result = await teamsService.list(req.query);
    sendSuccess(res, result);
  },

  async create(req, res) {
    const user = await teamsService.create(req.body);
    await auditLogService.record({
      req,
      actorId: req.user.id,
      module: "TEAMS",
      action: "User Created",
      target: `Created user ${user.email} (Role: ${user.role?.name || "None"})`,
      status: "SUCCESS",
    });
    sendSuccess(res, user, "User created successfully", 201);
  },

  async update(req, res) {
    const user = await teamsService.update(req.params.id, req.body);
    const changes = [];
    if (req.body.email !== undefined) changes.push(`email -> ${user.email}`);
    if (req.body.role !== undefined) changes.push(`role -> ${user.role?.name || ""}`);
    if (req.body.password) changes.push("password changed");
    if (req.body.isActive !== undefined) changes.push(`status -> ${user.isActive ? "Active" : "Inactive"}`);
    await auditLogService.record({
      req,
      actorId: req.user.id,
      module: "TEAMS",
      action: "User Updated",
      target: `Updated user ${user.email}${changes.length ? ` (${changes.join(", ")})` : ""}`,
      status: "SUCCESS",
    });
    sendSuccess(res, user, "User updated successfully");
  },

  async remove(req, res) {
    const deleted = await teamsService.remove(req.params.id);
    await auditLogService.record({
      req,
      actorId: req.user.id,
      module: "TEAMS",
      action: "User Deleted",
      target: `Deleted user ${deleted.email}`,
      status: "SUCCESS",
    });
    sendSuccess(res, null, "User deleted successfully");
  },
};
