import { Role } from "./role.model.js";

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export const roleRepository = {
  async findPaginated({ page = 1, limit = 7, search = "", status = "" }) {
    const filter = {};
    if (search.trim()) {
      filter.name = { $regex: escapeRegex(search.trim()), $options: "i" };
    }
    if (status === "active") {
      filter.isActive = true;
    } else if (status === "inactive") {
      filter.isActive = false;
    }

    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      Role.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Role.countDocuments(filter),
    ]);

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  },

  findByName(name) {
    return Role.findOne({ name: { $regex: `^${escapeRegex(name)}$`, $options: "i" } });
  },

  findByNameExcludingId(name, excludeId) {
    return Role.findOne({
      name: { $regex: `^${escapeRegex(name)}$`, $options: "i" },
      _id: { $ne: excludeId },
    });
  },

  findById(id) {
    return Role.findById(id);
  },

  create(data) {
    return Role.create(data);
  },

  updateById(id, data) {
    return Role.findByIdAndUpdate(id, data, { returnDocument: "after" });
  },

  deleteById(id) {
    return Role.findByIdAndDelete(id);
  },
};
