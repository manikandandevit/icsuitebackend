import mongoose from "mongoose";

const documentFolderSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    description: { type: String, default: "", trim: true, maxlength: 300 },
  },
  { timestamps: true, collection: "DocumentFolder" }
);

documentFolderSchema.index({ userId: 1, createdAt: -1 });

export const DocumentFolder = mongoose.model("DocumentFolder", documentFolderSchema);
