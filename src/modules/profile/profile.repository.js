import { User } from "../auth/auth.model.js";

export const profileRepository = {
  findById(id) {
    return User.findById(id).populate("role", "name permissions");
  },
  findByUserNameExcludingId(userName, excludeId) {
    return User.findOne({ userName, _id: { $ne: excludeId } });
  },
  updateById(id, data) {
    return User.findByIdAndUpdate(id, data, { returnDocument: "after" }).populate(
      "role",
      "name permissions"
    );
  },
};
