import { ApiError } from "../../utils/ApiError.js";
import { Role } from "../roles/role.model.js";
import { PERMISSION_MODULES } from "./permissions.constants.js";

function formatRolePermissions(role) {
  const result = {};
  const raw = role.permissions;
  for (const mod of PERMISSION_MODULES) {
    const entry = raw instanceof Map ? raw.get(mod.key) : raw?.[mod.key];
    result[mod.key] = {
      view: Boolean(entry?.view),
      add: Boolean(entry?.add),
      edit: Boolean(entry?.edit),
      delete: Boolean(entry?.delete),
    };
  }
  return result;
}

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
      permissions: formatRolePermissions(role),
    };
  },

  async updateByRoleId(roleId, permissions) {
    const normalized = {};
    for (const mod of PERMISSION_MODULES) {
      const p = permissions[mod.key] || {};
      const add = Boolean(p.add);
      const edit = Boolean(p.edit);
      const del = Boolean(p.delete);
      const view = Boolean(p.view) || add || edit || del;
      normalized[mod.key] = { view, add, edit, delete: del };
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
      permissions: formatRolePermissions(updated),
    };
  },
};
