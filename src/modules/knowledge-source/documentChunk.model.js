import mongoose from "mongoose";

const documentChunkSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    folderId: { type: mongoose.Schema.Types.ObjectId, ref: "DocumentFolder", default: null, index: true },
    documentId: { type: mongoose.Schema.Types.ObjectId, ref: "InternalDocument", required: true, index: true },
    originalName: { type: String, required: true },
    chunkIndex: { type: Number, required: true },
    text: { type: String, required: true },
    embedding: { type: [Number], default: [] },
  },
  { timestamps: true, collection: "DocumentChunk" }
);

documentChunkSchema.index({ documentId: 1, chunkIndex: 1 });

export const DocumentChunk = mongoose.model("DocumentChunk", documentChunkSchema);
