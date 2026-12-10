import { resolveUserPermissions } from "../permissions/permissions.constants.js";

// Shapes what we send back. Never send passwords or token hashes.
export function toUserDto(user) {
  return {
    id: user._id.toString(),
    email: user.email,
    userName: user.userName,
    mobileNumber: user.mobileNumber || "",
    profileImage: user.profileImage || null,
    typeofUser: user.typeofUser,
    role: user.role
      ? user.role._id
        ? { id: user.role._id.toString(), name: user.role.name || "" }
        : user.role.toString()
      : null,
    permissions: resolveUserPermissions(user),
    isActive: user.isActive,
    isEmailVerified: user.isEmailVerified,
    isProfileCompleted: Boolean(user.isProfileCompleted),
    twoFactorEnabled: Boolean(user.twoFactorEnabled),
    lastLoginAt: user.lastLoginAt,
    lastLoginMeta: user.lastLoginMeta || {
      ip: "",
      device: "",
      browser: "",
      location: "",
    },
    createdAt: user.createdAt,
  };
}
