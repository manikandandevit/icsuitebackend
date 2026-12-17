import mongoose from "mongoose";

const stepSchema = new mongoose.Schema(
  {
    icon: { type: String, default: "⚡" },
    label: { type: String, required: true },
    detail: { type: String, default: "" },
  },
  { _id: false }
);

const pendingApprovalSchema = new mongoose.Schema(
  {
    toolName: { type: String, required: true },
    summary: { type: String, required: true },
    args: { type: mongoose.Schema.Types.Mixed, default: {} },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
    },
  },
  { _id: false }
);

const messageSchema = new mongoose.Schema(
  {
    role: { type: String, enum: ["user", "agent"], required: true },
    // A message that carries a document has no chat text
    text: {
      type: String,
      default: "",
      required: function () {
        return !this.report;
      },
    },
    steps: { type: [stepSchema], default: [] },
    pendingApproval: { type: pendingApprovalSchema, default: null },
    report: { type: mongoose.Schema.Types.Mixed, default: null },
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
