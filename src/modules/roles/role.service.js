import { ApiError } from "../../utils/ApiError.js";
import { roleRepository } from "./role.repository.js";

function toRoleDto(role) {
  return {
    id: role._id.toString(),
    name: role.name,
    description: role.description || "",
    isActive: Boolean(role.isActive),
    createdAt: role.createdAt,
    updatedAt: role.updatedAt,
  };
}

export const roleService = {
  async list({ page = 1, limit = 7, search = "", status = "" }) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(50, Math.max(1, Number(limit) || 7));
    const result = await roleRepository.findPaginated({
      page: safePage,
      limit: safeLimit,
      search,
      status,
    });
    return {
      ...result,
      items: result.items.map(toRoleDto),
    };
  },

  async create({ name, description, isActive }) {
    const existing = await roleRepository.findByName(name);
    if (existing) throw ApiError.conflict("Role already exists");

    const role = await roleRepository.create({
      name,
      description: description || "",
      isActive: isActive ?? true,
    });
    return toRoleDto(role);
  },

  async update(id, data) {
    if (data.name) {
      const existing = await roleRepository.findByNameExcludingId(data.name, id);
      if (existing) throw ApiError.conflict("Role name already exists");
    }

    const updated = await roleRepository.updateById(id, data);
    if (!updated) throw ApiError.notFound("Role not found");
    return toRoleDto(updated);
  },

  async remove(id) {
    const deleted = await roleRepository.deleteById(id);
    if (!deleted) throw ApiError.notFound("Role not found");
    return toRoleDto(deleted);
  },
};
