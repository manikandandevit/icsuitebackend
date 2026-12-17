import mongoose from "mongoose";

// One file a user has downloaded. Agent documents keep a full copy, so they stay available after the chat is deleted.
const agentDownloadSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    // Same file downloaded again updates this entry instead of adding a new one
    key: { type: String, required: true },
    kind: { type: String, enum: ["document", "attachment", "file"], required: true },
    title: { type: String, required: true },
    type: { type: String, default: "" },
    sourceName: { type: String, default: "" },
    report: { type: mongoose.Schema.Types.Mixed, default: null },
    ref: { type: mongoose.Schema.Types.Mixed, default: {} },
    downloads: { type: Number, default: 0 },
    lastDownloadedAt: { type: Date, required: true },
  },
  { timestamps: true, collection: "AgentDownload" }
);

agentDownloadSchema.index({ userId: 1, key: 1 }, { unique: true });
agentDownloadSchema.index({ userId: 1, lastDownloadedAt: -1 });

export const AgentDownload = mongoose.model("AgentDownload", agentDownloadSchema);
