import mongoose from "mongoose";

const auditMetaSchema = new mongoose.Schema(
  {
    ip: { type: String, default: "" },
    device: { type: String, default: "" },
    browser: { type: String, default: "" },
    location: { type: String, default: "" },
  },
  { _id: false }
);

const auditLogSchema = new mongoose.Schema(
  {
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    userName: { type: String, default: "unknown", trim: true },
    roleName: { type: String, default: "—", trim: true },
    module: { type: String, required: true, trim: true },
    action: { type: String, required: true, trim: true },
    target: { type: String, default: "", trim: true },
    status: { type: String, enum: ["SUCCESS", "FAILED"], default: "SUCCESS" },
    meta: { type: auditMetaSchema, default: () => ({}) },
    aiUsage: {
      provider: { type: String, default: "" },
      model: { type: String, default: "" },
      promptTokens: { type: Number, default: 0 },
      completionTokens: { type: Number, default: 0 },
      totalTokens: { type: Number, default: 0 },
    },
  },
  { timestamps: true, collection: "AuditLog" }
);

auditLogSchema.index({ createdAt: -1 });

export const AuditLog = mongoose.model("AuditLog", auditLogSchema);
