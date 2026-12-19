import mongoose from "mongoose";

const attachmentSchema = new mongoose.Schema(
  {
    fileName: { type: String, required: true },
    originalName: { type: String, required: true },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true },
  },
  { _id: false }
);

const agentActionSchema = new mongoose.Schema(
  {
    agentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Agent",
      required: true,
      index: true,
    },
    chatId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "AgentChat",
      default: null,
    },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, default: "", trim: true, maxlength: 4000 },
    assignedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    assignedTo: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ["pending", "completed"],
      default: "pending",
    },
    reviewText: { type: String, default: "", trim: true, maxlength: 4000 },
    attachments: { type: [attachmentSchema], default: [] },
    completedAt: { type: Date, default: null },
    dueAt: { type: Date, default: null },
    // The automation rule that made this task
    ruleId: { type: mongoose.Schema.Types.ObjectId, default: null },
    // Follow-up: when the reminder goes out, and when each email was sent
    remindAt: { type: Date, default: null },
    remindedAt: { type: Date, default: null },
    escalatedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

agentActionSchema.index({ status: 1, dueAt: 1 });

export const AgentAction = mongoose.model("AgentAction", agentActionSchema);
