import { sendSuccess } from "../../utils/ApiResponse.js";
import { auditLogService } from "../audit-logs/auditLog.service.js";
import { brandingService } from "./branding.service.js";

export const brandingController = {
  async get(req, res) {
    sendSuccess(res, await brandingService.get());
  },

  async image(req, res) {
    const img = await brandingService.getImage(req.params.kind);
    // The link changes with every upload, so browsers can keep the image
    res.set({
      "Content-Type": img.mimeType,
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    });
    res.send(img.data);
  },

  async update(req, res) {
    const data = await brandingService.update(req.user.id, req.body);
    await auditLogService.record({
      req,
      actorId: req.user.id,
      module: "SETTINGS",
      action: "Branding Updated",
      target: `Palette: ${data.palette}`,
      status: "SUCCESS",
    });
    sendSuccess(res, data, "Branding saved");
  },
};
