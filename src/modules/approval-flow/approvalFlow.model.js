import mongoose from "mongoose";

// One approver and the lifecycle stages they look after
const flowStepSchema = new mongoose.Schema(
  {
    approverId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    stageIds: { type: [mongoose.Schema.Types.ObjectId], ref: "LifecycleStage", default: [] },
  },
  { _id: false }
);

// One document for the whole app: who approves a new agent, in this order
const approvalFlowSchema = new mongoose.Schema(
  {
    key: { type: String, default: "default", unique: true },
    // The approvers in order, the same people as in steps. Flows saved before steps have only this.
    approverIds: { type: [mongoose.Schema.Types.ObjectId], ref: "User", default: [] },
    steps: { type: [flowStepSchema], default: [] },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true, collection: "ApprovalFlow" }
);

export const ApprovalFlow = mongoose.model("ApprovalFlow", approvalFlowSchema);
