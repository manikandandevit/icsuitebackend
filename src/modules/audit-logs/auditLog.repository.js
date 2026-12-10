import { AuditLog } from "./auditLog.model.js";

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export const auditLogRepository = {
  create(data) {
    return AuditLog.create(data);
  },

  deleteById(id) {
    return AuditLog.findByIdAndDelete(id);
  },

  async findPaginated({ page = 1, limit = 7, search = "", module = "", status = "" }) {
    const filter = {};
    if (search.trim()) {
      const regex = { $regex: escapeRegex(search.trim()), $options: "i" };
      filter.$or = [{ userName: regex }, { action: regex }, { target: regex }];
    }
    if (module && module !== "ALL") {
      filter.module = module;
    }
    if (status === "SUCCESS" || status === "FAILED") {
      filter.status = status;
    }

    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      AuditLog.find(filter)
        .populate({
          path: "actorId",
          select: "userName typeofUser role",
          populate: { path: "role", select: "name" },
        })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      AuditLog.countDocuments(filter),
    ]);

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  },
};
