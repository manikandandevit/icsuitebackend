import mongoose from "mongoose";

// PALETTE_IDS must match the palettes in frontend/src/theme/palettes.ts
export const PALETTE_IDS = [
  "default",
  "teal",
  "blue",
  "green",
  "orange",
  "ocean",
  "sage",
  "lavender",
  "mist",
  "aurora",
  "emerald",
  "berry",
  "coffee",
  "graphite",
  "coral",
];

const imageSchema = new mongoose.Schema(
  {
    mimeType: { type: String, required: true },
    data: { type: Buffer, required: true },
    updatedAt: { type: Date, required: true },
  },
  { _id: false }
);

// One document for the whole app: the logo and colors every user sees
const brandingSchema = new mongoose.Schema(
  {
    key: { type: String, default: "default", unique: true },
    palette: { type: String, enum: PALETTE_IDS, default: "default" },
    logo: { type: imageSchema, default: null },
    icon: { type: imageSchema, default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true, collection: "Branding" }
);

export const Branding = mongoose.model("Branding", brandingSchema);
