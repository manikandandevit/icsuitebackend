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

export const HEX_COLOR = /^#[0-9a-f]{6}$/i;

// Parts of the app with an own color. Must match COLOR_GROUPS in frontend/src/theme/palettes.ts
export const COLOR_KEYS = [
  "sidebar",
  "sidebarText",
  "sidebarActive",
  "navbar",
  "navbarText",
  "button",
  "buttonText",
  "page",
  "card",
  "text",
  "field",
  "fieldText",
  "fieldBorder",
  "banner",
  "table",
  "accent",
  "toast",
  "toastText",
  "toastSuccess",
  "toastError",
  "toastInfo",
];

const ownColor = { type: String, match: HEX_COLOR, default: null };

// One document for the whole app: the logo and colors every user sees
const brandingSchema = new mongoose.Schema(
  {
    key: { type: String, default: "default", unique: true },
    palette: { type: String, enum: PALETTE_IDS, default: "default" },
    // Own colors on top of the palette, null = the palette's color
    colors: Object.fromEntries(COLOR_KEYS.map((key) => [key, ownColor])),
    logo: { type: imageSchema, default: null },
    icon: { type: imageSchema, default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true, collection: "Branding" }
);

export const Branding = mongoose.model("Branding", brandingSchema);
