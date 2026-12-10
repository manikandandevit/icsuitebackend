import bcrypt from "bcryptjs";
import { ApiError } from "../../utils/ApiError.js";
import { accountSecurityRepository } from "./accountSecurity.repository.js";
import { toProfileDto } from "../profile/profile.dto.js";

export const accountSecurityService = {
  async changePassword(userId, { currentPassword, newPassword }) {
    const user = await accountSecurityRepository.findByIdWithPassword(userId);
    if (!user) throw ApiError.notFound("User not found");

    const ok = await bcrypt.compare(currentPassword, user.password);
    if (!ok) throw ApiError.unauthorized("Current password is incorrect");

    if (currentPassword === newPassword) {
      throw ApiError.badRequest("New password must be different from the current one");
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await accountSecurityRepository.updateById(userId, { password: hashedPassword });
  },

  async enableTwoFactor(userId, secret) {
    const user = await accountSecurityRepository.updateById(userId, {
      twoFactorEnabled: true,
      twoFactorSecret: secret,
    });
    if (!user) throw ApiError.notFound("User not found");
    return toProfileDto(user);
  },

  async disableTwoFactor(userId) {
    const user = await accountSecurityRepository.updateById(userId, {
      twoFactorEnabled: false,
      twoFactorSecret: null,
    });
    if (!user) throw ApiError.notFound("User not found");
    return toProfileDto(user);
  },
};
