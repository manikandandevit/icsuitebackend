import mongoose from "mongoose";

const runStepSchema = new mongoose.Schema(
  {
    icon: { type: String, default: "⚡" },
    label: { type: String, required: true },
    detail: { type: String, default: "" },
  },
  { _id: false }
);

const agentRunSchema = new mongoose.Schema(
  {
    agentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Agent",
      required: true,
      index: true,
    },
    triggeredBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    mode: { type: String, default: "manual" },
    status: { type: String, enum: ["success", "error"], default: "success" },
    summary: { type: String, default: "" },
    steps: { type: [runStepSchema], default: [] },
    error: { type: String, default: "" },
    trigger: { type: String, enum: ["manual", "schedule"], default: "manual" },
    // Sensitive actions the agent wants to do. Nothing happens until someone approves.
    approvals: {
      type: [
        new mongoose.Schema({
          toolName: { type: String, required: true },
          summary: { type: String, required: true },
          args: { type: mongoose.Schema.Types.Mixed, default: {} },
          status: { type: String, enum: ["pending", "approved", "rejected"], default: "pending" },
          resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        }),
      ],
      default: [],
    },
    durationMs: { type: Number, default: 0 },
  },
  { timestamps: true, collection: "AgentRun" }
);

agentRunSchema.index({ agentId: 1, createdAt: -1 });

export const AgentRun = mongoose.model("AgentRun", agentRunSchema);
