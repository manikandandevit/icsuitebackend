import { ApiError } from "../../utils/ApiError.js";
import { profileRepository } from "./profile.repository.js";
import { toProfileDto } from "./profile.dto.js";

export const profileService = {
  async getMe(userId) {
    const user = await profileRepository.findById(userId);
    if (!user) throw ApiError.notFound("User not found");
    return toProfileDto(user);
  },

  async updateProfile(userId, { userName, mobileNumber, profileImage }) {
    const currentUser = await profileRepository.findById(userId);
    if (!currentUser) throw ApiError.notFound("User not found");

    const existing = await profileRepository.findByUserNameExcludingId(userName, userId);
    if (existing) {
      throw ApiError.conflict("UserName is already taken");
    }

    const cleanedMobile = (mobileNumber || "").trim();
    if (!currentUser.isProfileCompleted && !cleanedMobile) {
      throw ApiError.badRequest("Mobile number is required to complete your profile");
    }

    const updateData = {
      userName,
      mobileNumber: cleanedMobile,
      isProfileCompleted: Boolean(userName && cleanedMobile) || currentUser.isProfileCompleted,
    };
    if (profileImage !== undefined) {
      updateData.profileImage = profileImage;
    }

    const updated = await profileRepository.updateById(userId, updateData);
    return toProfileDto(updated);
  },
};
