import { Router } from "express";
import { requireAuth } from "../../middlewares/auth.middleware.js";
import { validate } from "../../middlewares/validate.middleware.js";
import { profileController } from "./profile.controller.js";
import { updateProfileSchema } from "./profile.validation.js";

const router = Router();

router.get("/me", requireAuth, profileController.getMe);
router.patch("/", requireAuth, validate(updateProfileSchema), profileController.updateProfile);

export default router;
