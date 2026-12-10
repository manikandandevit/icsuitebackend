import crypto from "crypto";
import bcrypt from "bcryptjs";
import { ApiError } from "../../utils/ApiError.js";
import { teamsRepository } from "./teams.repository.js";

function toTeamUserDto(user) {
  return {
    id: user._id.toString(),
    email: user.email,
    userName: user.userName,
    role: user.role
      ? { id: user.role._id?.toString() || user.role.toString(), name: user.role.name || "" }
      : null,
    isActive: Boolean(user.isActive),
    isProfileCompleted: Boolean(user.isProfileCompleted),
    createdAt: user.createdAt,
  };
}

async function generateUniqueUserName(email) {
  const base = email
    .split("@")[0]
    .toLowerCase()
    .replace(/[^a-z0-9_.]/g, "_")
    .slice(0, 20) || "user";

  const candidate = base.length >= 3 ? base : `${base}_user`;
  const existing = await teamsRepository.findByUserName(candidate);
  if (!existing) return candidate;

  return `${candidate.slice(0, 20)}_${crypto.randomInt(1000, 9999)}`;
}

export const teamsService = {
  async list({ page = 1, limit = 7, search = "", status = "" }) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeLimit = Math.min(50, Math.max(1, Number(limit) || 7));
    const result = await teamsRepository.findPaginated({
      page: safePage,
      limit: safeLimit,
      search,
      status,
    });
    return {
      ...result,
      items: result.items.map(toTeamUserDto),
    };
  },

  async create({ email, password, role: roleId }) {
    const existing = await teamsRepository.findByEmail(email);
    if (existing) throw ApiError.conflict("Email is already registered");

    const roleDoc = await teamsRepository.findRoleById(roleId);
    if (!roleDoc) throw ApiError.badRequest("Selected role does not exist");

    const userName = await generateUniqueUserName(email);
    const hashedPassword = await bcrypt.hash(password, 10);

    const created = await teamsRepository.create({
      email,
      userName,
      password: hashedPassword,
      role: roleDoc._id,
      typeofUser: "user",
      isActive: true,
      isProfileCompleted: false,
    });

    const populated = await teamsRepository.findById(created._id);
    return toTeamUserDto(populated);
  },

  async update(id, { email, password, role: roleId, isActive }) {
    const user = await teamsRepository.findById(id);
    if (!user) throw ApiError.notFound("User not found");
    if (user.typeofUser === "superadmin") {
      throw ApiError.forbidden("Cannot modify superadmin from Teams");
    }

    const updateData = {};
    if (email !== undefined) {
      const existing = await teamsRepository.findByEmailExcludingId(email, id);
      if (existing) throw ApiError.conflict("Email is already registered");
      updateData.email = email;
    }
    if (password) {
      updateData.password = await bcrypt.hash(password, 10);
    }
    if (roleId !== undefined) {
      const roleDoc = await teamsRepository.findRoleById(roleId);
      if (!roleDoc) throw ApiError.badRequest("Selected role does not exist");
      updateData.role = roleDoc._id;
    }
    if (isActive !== undefined) {
      updateData.isActive = isActive;
    }

    const updated = await teamsRepository.updateById(id, updateData);
    return toTeamUserDto(updated);
  },

  async remove(id) {
    const user = await teamsRepository.findById(id);
    if (!user) throw ApiError.notFound("User not found");
    if (user.typeofUser === "superadmin") {
      throw ApiError.forbidden("Cannot delete superadmin");
    }
    await teamsRepository.deleteById(id);
    return toTeamUserDto(user);
  },
};
