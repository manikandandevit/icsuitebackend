import mongoose from "mongoose";

const loginMetaSchema = new mongoose.Schema(
  {
    ip: { type: String, default: "" },
    device: { type: String, default: "" },
    browser: { type: String, default: "" },
    location: { type: String, default: "" },
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    userName: { type: String, required: true, unique: true, lowercase: true, trim: true },
    mobileNumber: { type: String, trim: true, default: "" },
    password: { type: String, required: true, select: false },
    profileImage: { type: String, default: "" },
    typeofUser: { type: String, enum: ["superadmin", "user"], default: "user" },
    role: { type: mongoose.Schema.Types.ObjectId, ref: "Role", default: null },
    isActive: { type: Boolean, default: true },
    isEmailVerified: { type: Boolean, default: false },
    isProfileCompleted: { type: Boolean, default: false },
    twoFactorEnabled: { type: Boolean, default: false },
    twoFactorSecret: { type: String, default: null, select: false },
    // Older single session. Still accepted until it logs out, so nobody is logged out by the change to sessions.
    activeTokenJti: { type: String, default: null },
    activeTokenExp: { type: Date, default: null },
    refreshTokenHash: { type: String, default: null, select: false },
    // One entry per signed-in browser or device. Logout removes only its own entry.
    sessions: {
      type: [new mongoose.Schema({ jti: { type: String, required: true }, expiresAt: { type: Date, required: true } }, { _id: false })],
      default: [],
    },
    failedLoginAttempts: { type: Number, default: 0 },
    lockUntil: { type: Date, default: null },
    resetOtpHash: { type: String, default: null, select: false },
    resetOtpExp: { type: Date, default: null, select: false },
    lastLoginAt: { type: Date, default: null },
    lastLoginMeta: { type: loginMetaSchema, default: () => ({}) },
  },
  { timestamps: true, collection: "User" }
);

export const User = mongoose.model("User", userSchema);
