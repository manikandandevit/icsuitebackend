import mongoose from "mongoose";

const messageSchema = new mongoose.Schema(
  {
    role: { type: String, enum: ["user", "agent"], required: true },
    text: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

// One chat conversation between a user and one of their agents
const agentChatSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    agentId: { type: mongoose.Schema.Types.ObjectId, ref: "Agent", required: true },
    title: { type: String, trim: true, default: "New chat" },
    messages: { type: [messageSchema], default: [] },
  },
  { timestamps: true, collection: "AgentChat" }
);

agentChatSchema.index({ userId: 1, agentId: 1, updatedAt: -1 });

export const AgentChat = mongoose.model("AgentChat", agentChatSchema);
