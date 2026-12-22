import mongoose from "mongoose";

// Stages an agent goes through, e.g. Propose → Screen → … → Retire (master data)
const lifecycleStageSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    // Lower case copy of name, so "Test" and "test" cannot both exist
    nameKey: { type: String, required: true, unique: true },
    // Position in the lifecycle, 1 is first
    order: { type: Number, required: true, unique: true },
    description: { type: String, trim: true, default: "" },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true, collection: "agent_lifecycle_stages" }
);

export const LifecycleStage = mongoose.model("LifecycleStage", lifecycleStageSchema);
