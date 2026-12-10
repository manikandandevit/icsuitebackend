import { User } from "./auth.model.js";
import { TokenBlacklist } from "./tokenBlacklist.model.js";

// Only this file talks to the database for auth.
export const authRepository = {
  findByEmailOrUserName(email, userName) {
    return User.findOne({ $or: [{ email }, { userName }] });
  },
  findByEmail(email) {
    return User.findOne({ email });
  },
  findByEmailWithResetOtp(email) {
    return User.findOne({ email }).select("+resetOtpHash +resetOtpExp");
  },
  findByUserNameExcludingId(userName, excludeId) {
    return User.findOne({ userName, _id: { $ne: excludeId } });
  },
  findByIdentifierWithSecrets(identifier) {
    const normalized = identifier.trim().toLowerCase();
    return User.findOne({
      $or: [{ email: normalized }, { userName: normalized }],
    })
      .select("+password +refreshTokenHash")
      .populate("role", "name permissions");
  },
  findById(id) {
    return User.findById(id).populate("role", "name permissions");
  },
  findByIdWithPassword(id) {
    return User.findById(id).select("+password");
  },
  findByIdWithTwoFactor(id) {
    return User.findById(id).select("+twoFactorSecret").populate("role", "name permissions");
  },
  findByIdWithRefresh(id) {
    return User.findById(id).select("+refreshTokenHash");
  },
  create(data) {
    return User.create(data);
  },
  updateById(id, data) {
    return User.findByIdAndUpdate(id, data, { returnDocument: "after" }).populate(
      "role",
      "name permissions"
    );
  },
  blacklistToken({ jti, userId, reason, expiresAt }) {
    return TokenBlacklist.updateOne(
      { jti },
      { $setOnInsert: { jti, userId, reason, expiresAt } },
      { upsert: true }
    );
  },
};
