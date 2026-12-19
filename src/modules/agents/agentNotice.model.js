import mongoose from "mongoose";

const KEEP_SECONDS = 24 * 60 * 60;

// Remembers what an agent has already reported, so the same alert or rule is not sent again within a day
const agentNoticeSchema = new mongoose.Schema(
  {
    agentId: { type: mongoose.Schema.Types.ObjectId, ref: "Agent", required: true },
    key: { type: String, required: true },
    createdAt: { type: Date, default: Date.now },
  },
  { collection: "AgentNotice" }
);

agentNoticeSchema.index({ agentId: 1, key: 1 }, { unique: true });
agentNoticeSchema.index({ createdAt: 1 }, { expireAfterSeconds: KEEP_SECONDS });

export const AgentNotice = mongoose.model("AgentNotice", agentNoticeSchema);

/** Returns false when this was already reported in the last 24 hours */
export async function claimNotice(agentId, key) {
  try {
    await AgentNotice.create({ agentId, key });
    return true;
  } catch (err) {
    if (err.code === 11000) return false;
    throw err;
  }
}

export const releaseNotice = (agentId, key) => AgentNotice.deleteOne({ agentId, key });
