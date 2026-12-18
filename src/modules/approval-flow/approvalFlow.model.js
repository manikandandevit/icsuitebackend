import mongoose from "mongoose";

// One document for the whole app: who approves a new agent, in this order
const approvalFlowSchema = new mongoose.Schema(
  {
    key: { type: String, default: "default", unique: true },
    approverIds: { type: [mongoose.Schema.Types.ObjectId], ref: "User", default: [] },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true, collection: "ApprovalFlow" }
);

export const ApprovalFlow = mongoose.model("ApprovalFlow", approvalFlowSchema);
