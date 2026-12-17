import mongoose from "mongoose";

const aiSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, default: "default", unique: true },
    provider: {
      type: String,
      enum: ["groq", "openrouter", "openai"],
      default: "groq",
    },
    apiKey: { type: String, default: "" },
    model: { type: String, default: "llama-3.3-70b-versatile", trim: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true, collection: "AiSettings" }
);

export const AiSettings = mongoose.model("AiSettings", aiSettingsSchema);
