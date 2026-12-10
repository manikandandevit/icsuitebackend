import { User } from "../auth/auth.model.js";

export const accountSecurityRepository = {
  findByIdWithPassword(id) {
    return User.findById(id).select("+password");
  },
  updateById(id, data) {
    return User.findByIdAndUpdate(id, data, { returnDocument: "after" });
  },
};
