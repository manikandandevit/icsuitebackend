import { z } from "zod";
import { ApiError } from "../../utils/ApiError.js";
import { Branding, PALETTE_IDS } from "./branding.model.js";

const MAX_IMAGE_BYTES = 1024 * 1024;

// First bytes of each allowed type. SVG is not allowed because it can carry scripts.
const IMAGE_TYPES = {
  "image/png": (b) => b.subarray(0, 4).toString("hex") === "89504e47",
  "image/jpeg": (b) => b.subarray(0, 3).toString("hex") === "ffd8ff",
  "image/webp": (b) => b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP",
};

// Left out = no change, null = back to the default image
const image = z.string().max(2 * 1024 * 1024, "Logo must be 1 MB or smaller").nullable().optional();

export const updateBrandingSchema = z.object({
  palette: z.enum(PALETTE_IDS).optional(),
  logo: image,
  icon: image,
});

function parseImage(dataUrl) {
  const [, mimeType, base64] = /^data:([a-z/]+);base64,(.+)$/.exec(dataUrl) || [];
  const data = Buffer.from(base64 || "", "base64");
  if (!IMAGE_TYPES[mimeType]?.(data)) throw ApiError.badRequest("Logo must be a PNG, JPG or WebP image");
  if (data.length > MAX_IMAGE_BYTES) throw ApiError.badRequest("Logo must be 1 MB or smaller");
  return { mimeType, data, updatedAt: new Date() };
}

const imagePath = (kind, img) =>
  img ? `/api/settings/branding/${kind}?v=${new Date(img.updatedAt).getTime()}` : null;

const toDto = (doc) => ({
  palette: doc?.palette || "default",
  logo: imagePath("logo", doc?.logo),
  icon: imagePath("icon", doc?.icon),
});

export const brandingService = {
  async get() {
    return toDto(await Branding.findOne({ key: "default" }).select("-logo.data -icon.data").lean());
  },

  async getImage(kind) {
    const doc = ["logo", "icon"].includes(kind) ? await Branding.findOne({ key: "default" }).select(kind) : null;
    if (!doc?.[kind]) throw ApiError.notFound("Logo not found");
    return doc[kind];
  },

  async update(actorId, { palette, logo, icon }) {
    const changes = { updatedBy: actorId };
    if (palette) changes.palette = palette;
    if (logo !== undefined) changes.logo = logo && parseImage(logo);
    if (icon !== undefined) changes.icon = icon && parseImage(icon);
    const doc = await Branding.findOneAndUpdate(
      { key: "default" },
      { $set: changes },
      { upsert: true, returnDocument: "after" }
    );
    return toDto(doc);
  },
};
