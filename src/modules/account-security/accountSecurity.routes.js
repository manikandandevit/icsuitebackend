import { Router } from "express";
import { requireAuth } from "../../middlewares/auth.middleware.js";
import { validate } from "../../middlewares/validate.middleware.js";
import { accountSecurityController } from "./accountSecurity.controller.js";
import { changePasswordSchema, enable2faSchema } from "./accountSecurity.validation.js";

const router = Router();

router.post(
  "/change-password",
  requireAuth,
  validate(changePasswordSchema),
  accountSecurityController.changePassword
);
router.post(
  "/2fa/enable",
  requireAuth,
  validate(enable2faSchema),
  accountSecurityController.enableTwoFactor
);
router.post("/2fa/disable", requireAuth, accountSecurityController.disableTwoFactor);

export default router;
