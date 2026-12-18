import { Router } from "express";
import { requireAuth, requirePermission } from "../../middlewares/auth.middleware.js";
import { validate } from "../../middlewares/validate.middleware.js";
import { aiSettingsController } from "./aiSettings.controller.js";
import { brandingController } from "./branding.controller.js";
import { updateBrandingSchema } from "./branding.service.js";

const router = Router();

// Public: the login page needs the logo and colors before anyone signs in
router.get("/branding", brandingController.get);
router.get("/branding/:kind", brandingController.image);

router.use(requireAuth);

router.put("/branding", requirePermission("settings_global", "edit"), validate(updateBrandingSchema), brandingController.update);

router.get("/ai", requirePermission("settings_ai", "view"), aiSettingsController.getAiSettings);
router.put("/ai", requirePermission("settings_ai", "edit"), aiSettingsController.updateAiSettings);

export default router;
