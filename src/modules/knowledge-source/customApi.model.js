import mongoose from "mongoose";

const customApiSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    name: { type: String, required: true, trim: true },
    endpoint: { type: String, required: true, trim: true },
    method: { type: String, enum: ["GET", "POST"], default: "GET" },
    authType: { type: String, enum: ["none", "bearer", "api_key"], default: "none" },
    headerName: { type: String, trim: true, default: "x-api-key" },
    apiKey: { type: String, default: "", select: false },
  },
  { timestamps: true, collection: "CustomApiConnection" }
);

export const CustomApiConnection = mongoose.model(
  "CustomApiConnection",
  customApiSchema
);
