import mongoose from "mongoose";

// One message between an approver (question) and the agent's creator (answer) while the agent is waiting
const agentReviewSchema = new mongoose.Schema(
  {
    agentId: { type: mongoose.Schema.Types.ObjectId, ref: "Agent", required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    type: { type: String, enum: ["question", "answer"], required: true },
    stage: { type: Number, required: true },
    text: { type: String, required: true, trim: true },
    attachments: [
      {
        name: { type: String, required: true },
        mimeType: { type: String, required: true },
        size: { type: Number, required: true },
        data: { type: Buffer, required: true },
      },
    ],
    // Set when the agent is rejected, so the messages and files go away together with it
    deleteAt: { type: Date, default: null },
  },
  { timestamps: true, collection: "AgentReview" }
);

agentReviewSchema.index({ agentId: 1, createdAt: 1 });
agentReviewSchema.index({ deleteAt: 1 }, { expireAfterSeconds: 0 });

export const AgentReview = mongoose.model("AgentReview", agentReviewSchema);
