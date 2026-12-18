import { ApiError } from "../../utils/ApiError.js";
import { Role } from "../roles/role.model.js";
import { PERMISSION_ACTIONS, PERMISSION_MODULES, resolveRolePermissions } from "./permissions.constants.js";

export const permissionsService = {
  getModules() {
    return PERMISSION_MODULES;
  },

  async getByRoleId(roleId) {
    const role = await Role.findById(roleId);
    if (!role) throw ApiError.notFound("Role not found");
    return {
      roleId: role._id.toString(),
      roleName: role.name,
      modules: PERMISSION_MODULES,
      permissions: resolveRolePermissions(role),
    };
  },

  async updateByRoleId(roleId, permissions) {
    const normalized = {};
    for (const mod of PERMISSION_MODULES) {
      const p = permissions[mod.key] || {};
      const entry = Object.fromEntries(
        PERMISSION_ACTIONS.map((a) => [a, mod.actions.includes(a) && Boolean(p[a])])
      );
      // Any other action needs the page itself
      entry.view = Object.values(entry).some(Boolean);
      normalized[mod.key] = entry;
    }

    const updated = await Role.findByIdAndUpdate(
      roleId,
      { permissions: normalized },
      { returnDocument: "after" }
    );
    if (!updated) throw ApiError.notFound("Role not found");

    return {
      roleId: updated._id.toString(),
      roleName: updated.name,
      modules: PERMISSION_MODULES,
      permissions: resolveRolePermissions(updated),
    };
  },
};
