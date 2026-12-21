import mongoose from "mongoose";

const knowledgeConnectionSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    provider: {
      type: String,
      enum: [
        "google_drive",
        "google_slides",
        "google_weather",
        "google_solar",
        "google_elevation",
        "google_air_quality",
        "google_pollen",
        "google_earth_engine",
        "acra",
        "crif_bizinsights",
        "workday",
      ],
      required: true,
    },
    connectedEmail: { type: String, default: "" },
    accessToken: { type: String, required: true, select: false },
    refreshToken: { type: String, default: "", select: false },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true, collection: "KnowledgeConnection" }
);

knowledgeConnectionSchema.index({ userId: 1, provider: 1 }, { unique: true });

export const KnowledgeConnection = mongoose.model(
  "KnowledgeConnection",
  knowledgeConnectionSchema
);
