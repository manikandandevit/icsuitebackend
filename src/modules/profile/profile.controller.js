import { sendSuccess } from "../../utils/ApiResponse.js";
import { profileService } from "./profile.service.js";
import { auditLogService } from "../audit-logs/auditLog.service.js";

export const profileController = {
  async getMe(req, res) {
    const user = await profileService.getMe(req.user.id);
    sendSuccess(res, user);
  },

  async updateProfile(req, res) {
    const user = await profileService.updateProfile(req.user.id, req.body);
    const changed = [
      req.body.userName ? `userName: ${user.userName}` : null,
      req.body.mobileNumber !== undefined ? `mobile: ${user.mobileNumber || "cleared"}` : null,
      req.body.profileImage !== undefined ? "profileImage" : null,
    ].filter(Boolean);
    await auditLogService.record({
      req,
      actorId: req.user.id,
      userName: user.userName,
      module: "PROFILE",
      action: "Profile Updated",
      target: changed.join(", "),
      status: "SUCCESS",
    });
    sendSuccess(res, user, "Profile updated successfully");
  },
};
