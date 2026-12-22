import mongoose from "mongoose";

export const RISK_LEVELS = ["low", "moderate", "high", "critical"];

// Risk tiers of agents (master data), e.g. "Tier 1" with Low risk.
// Kept in its own collection, so the sample tiers of the first version are not used.
const riskTierSchema = new mongoose.Schema(
  {
    level: { type: String, required: true, trim: true },
    // Lower case copy of level, so "Tier 1" and "tier 1" cannot both exist
    levelKey: { type: String, required: true, unique: true },
    risk: { type: String, enum: RISK_LEVELS, required: true },
    description: { type: String, trim: true, default: "" },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true, collection: "agent_risk_tiers" }
);

export const RiskTier = mongoose.model("RiskTier", riskTierSchema);
