import mongoose from "mongoose";

const tokenBlacklistSchema = new mongoose.Schema(
  {
    jti: { type: String, required: true, unique: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    reason: {
      type: String,
      enum: ["logout", "new_login", "revoked"],
      default: "logout",
    },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true, collection: "TokenBlacklist" }
);

// MongoDB automatically deletes expired blacklist entries
tokenBlacklistSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const TokenBlacklist = mongoose.model("TokenBlacklist", tokenBlacklistSchema);
