import { User } from "../auth/auth.model.js";
import { Role } from "../roles/role.model.js";

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export const teamsRepository = {
  async findPaginated({ page = 1, limit = 7, search = "", status = "" }) {
    const filter = { typeofUser: "user" };
    if (search.trim()) {
      const regex = { $regex: escapeRegex(search.trim()), $options: "i" };
      filter.$or = [{ email: regex }, { userName: regex }];
    }
    if (status === "active") filter.isActive = true;
    else if (status === "inactive") filter.isActive = false;

    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      User.find(filter)
        .populate("role", "name")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      User.countDocuments(filter),
    ]);

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  },

  findByEmail(email) {
    return User.findOne({ email });
  },

  findByEmailExcludingId(email, excludeId) {
    return User.findOne({ email, _id: { $ne: excludeId } });
  },

  findByUserName(userName) {
    return User.findOne({ userName });
  },

  findRoleById(roleId) {
    return Role.findById(roleId);
  },

  findById(id) {
    return User.findById(id).populate("role", "name");
  },

  create(data) {
    return User.create(data);
  },

  updateById(id, data) {
    return User.findByIdAndUpdate(id, data, { returnDocument: "after" }).populate("role", "name");
  },

  deleteById(id) {
    return User.findByIdAndDelete(id);
  },
};
