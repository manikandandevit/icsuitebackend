import { ApiError } from "../../utils/ApiError.js";
import { auditLogRepository } from "./auditLog.repository.js";
import { getClientMeta } from "../../utils/fingerprint.js";
import { User } from "../auth/auth.model.js";

function toAuditLogDto(log) {
  let roleName = log.roleName;
  if ((!roleName || roleName === "—") && log.actorId) {
    roleName =
      log.actorId.typeofUser === "superadmin"
        ? "Superadmin"
        : log.actorId.role?.name || "User";
  }
  return {
    id: log._id.toString(),
    userName: log.userName || log.actorId?.userName || "unknown",
    roleName: roleName || "—",
    module: log.module,
    action: log.action,
    target: log.target || "—",
    status: log.status,
    meta: log.meta || { ip: "", device: "", browser: "", location: "" },
    createdAt: log.createdAt,
  };
}

export const auditLogService = {
  async record({
    req,
    actorId = null,
    userName = "",
    roleName = "",
    module,
    action,
    target = "",
    status = "SUCCESS",
    meta = null,
  }) {
    try {
      let resolvedUserName = userName;
      let resolvedRoleName = roleName;

      if (actorId && (!resolvedUserName || !resolvedRoleName)) {
        const u = await User.findById(actorId)
          .select("userName email typeofUser role")
          .populate("role", "name")
          .lean();
        if (u) {
          if (!resolvedUserName) resolvedUserName = u.userName || u.email || "unknown";
          if (!resolvedRoleName) {
            resolvedRoleName =
              u.typeofUser === "superadmin" ? "Superadmin" : u.role?.name || "User";
          }
        }
      }

      const clientMeta = meta || (req ? getClientMeta(req) : {});
      await auditLogRepository.create({
        actorId,
        userName: resolvedUserName || "unknown",
        roleName: resolvedRoleName || "—",
        module,
        action,
        target,
        status,
        meta: {
          ip: clientMeta.ip || "",
          device: clientMeta.device || "",
          browser: clientMeta.browser || "",
          location: clientMeta.location || "",
        },
      });
    } catch (err) {
      console.error("AuditLog write failed:", err.message);
    }
  },

  async remove(id) {
    const deleted = await auditLogRepository.deleteById(id);
    if (!deleted) throw ApiError.notFound("Audit log not found");
  },

  async list({ page = 1, limit = 7, search = "", module = "", status = "" }) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(50, Math.max(1, Number(limit) || 7));
    const result = await auditLogRepository.findPaginated({
      page: safePage,
      limit: safeLimit,
      search,
      module,
      status,
    });
    return {
      ...result,
      items: result.items.map(toAuditLogDto),
    };
  },
};
