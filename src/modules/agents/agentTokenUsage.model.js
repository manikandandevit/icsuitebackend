import mongoose from "mongoose";

// Running token totals for one user on one agent
const agentTokenUsageSchema = new mongoose.Schema(
  {
    agentId: { type: mongoose.Schema.Types.ObjectId, ref: "Agent", required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    promptTokens: { type: Number, default: 0 },
    completionTokens: { type: Number, default: 0 },
    totalTokens: { type: Number, default: 0 },
  },
  { timestamps: true, collection: "AgentTokenUsage" }
);

agentTokenUsageSchema.index({ agentId: 1, userId: 1 }, { unique: true });

export const AgentTokenUsage = mongoose.model("AgentTokenUsage", agentTokenUsageSchema);
