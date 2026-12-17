import { Router } from "express";
import { requireAuth } from "../../middlewares/auth.middleware.js";
import { aiSettingsController } from "./aiSettings.controller.js";

const router = Router();

router.use(requireAuth);

router.get("/ai", aiSettingsController.getAiSettings);
router.put("/ai", aiSettingsController.updateAiSettings);

export default router;
