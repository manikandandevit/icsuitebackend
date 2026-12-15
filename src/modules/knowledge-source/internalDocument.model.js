import mongoose from "mongoose";

const internalDocumentSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    folderId: { type: mongoose.Schema.Types.ObjectId, ref: "DocumentFolder", default: null, index: true },
    title: { type: String, required: true, trim: true },
    originalName: { type: String, required: true, trim: true },
    storedName: { type: String, required: true },
    mimeType: { type: String, default: "application/octet-stream" },
    size: { type: Number, default: 0 },
    summary: { type: String, default: "" },
    chunkCount: { type: Number, default: 0 },
    indexedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: "InternalDocument" }
);

export const InternalDocument = mongoose.model(
  "InternalDocument",
  internalDocumentSchema
);
