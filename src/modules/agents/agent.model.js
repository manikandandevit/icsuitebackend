import mongoose from "mongoose";

const agentSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    name: { type: String, required: true, trim: true },
    platform: { type: String, enum: ["vanden", "isafety", "agriculture"], default: "agriculture" },
    description: { type: String, trim: true, default: "" },
    instructions: { type: String, trim: true, default: "" },
    purpose: { type: String, trim: true, default: "" },
    control: { type: String, trim: true, default: "" },
    // Knowledge sources picked in step 2 of the Create Agent stepper
    connectors: { type: [String], default: [] },
    driveFileIds: { type: [String], default: [] },
    folderIds: { type: [mongoose.Schema.Types.ObjectId], ref: "DocumentFolder", default: [] },
    documentIds: { type: [mongoose.Schema.Types.ObjectId], ref: "InternalDocument", default: [] },
    customApiIds: { type: [mongoose.Schema.Types.ObjectId], ref: "CustomApiConnection", default: [] },
    // Users who can see and use this agent. Superadmins and the creator always can.
    allowedUserIds: { type: [mongoose.Schema.Types.ObjectId], ref: "User", default: [] },
    capabilities: { type: [String], default: [] },
    executionMode: { type: String, enum: ["on_demand", "autonomous", "hybrid"], default: "hybrid" },
    requireHumanApproval: { type: Boolean, default: true },
    automationRules: {
      type: [
        new mongoose.Schema(
          {
            name: { type: String, required: true, trim: true, maxlength: 120 },
            condition: { type: String, required: true, trim: true, maxlength: 400 },
            action: { type: String, required: true, trim: true, maxlength: 400 },
            assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
            enabled: { type: Boolean, default: true },
          },
          { _id: true }
        ),
      ],
      default: [],
    },
    isActive: { type: Boolean, default: true },
    // Nobody can open the agent until every step is approved, in order. Agents without steps need no approval.
    // One approver can reject it, which ends the flow.
    approval: {
      status: { type: String, enum: ["pending", "approved", "rejected"], default: "approved" },
      rejectedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      // Set when rejected. MongoDB deletes the agent by itself at this time (index below).
      deleteAt: { type: Date, default: null },
      // Questions and answers (AgentReview). "asked" = the creator has to answer. Back to "none" at each new stage.
      review: {
        state: { type: String, enum: ["none", "asked", "answered"], default: "none" },
        count: { type: Number, default: 0 },
      },
      steps: {
        type: [
          new mongoose.Schema(
            {
              approverId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
              approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
              approvedAt: { type: Date, default: null },
            },
            { _id: false }
          ),
        ],
        default: [],
      },
    },
    aiConfig: {
      provider: { type: String, enum: ["", "groq", "openrouter", "openai"], default: "" },
      apiKey: { type: String, default: "" },
      model: { type: String, default: "", trim: true },
    },
    tokenUsage: {
      promptTokens: { type: Number, default: 0 },
      completionTokens: { type: Number, default: 0 },
      totalTokens: { type: Number, default: 0 },
      lastProvider: { type: String, default: "" },
      lastModel: { type: String, default: "" },
    },
  },
  { timestamps: true, collection: "Agent" }
);

agentSchema.index({ userId: 1, createdAt: -1 });
// Only agents with a date in deleteAt are ever removed
agentSchema.index({ "approval.deleteAt": 1 }, { expireAfterSeconds: 0 });

export const Agent = mongoose.model("Agent", agentSchema);
