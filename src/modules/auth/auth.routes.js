import { Router } from "express";
import { authController } from "./auth.controller.js";
import {
  registerSchema,
  loginSchema,
  verify2faLoginSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
} from "./auth.validation.js";
import { validate } from "../../middlewares/validate.middleware.js";
import { requireAuth } from "../../middlewares/auth.middleware.js";
import {
  loginRateLimiter,
  refreshRateLimiter,
  forgotPasswordRateLimiter,
} from "../../middlewares/rateLimit.middleware.js";

const router = Router();

router.post("/register", validate(registerSchema), authController.register);
router.post("/login", loginRateLimiter, validate(loginSchema), authController.login);
router.post(
  "/login/2fa",
  loginRateLimiter,
  validate(verify2faLoginSchema),
  authController.verifyTwoFactorLogin
);
router.post("/refresh", refreshRateLimiter, authController.refresh);
router.post(
  "/forgot-password",
  forgotPasswordRateLimiter,
  validate(forgotPasswordSchema),
  authController.forgotPassword
);
router.post(
  "/reset-password",
  forgotPasswordRateLimiter,
  validate(resetPasswordSchema),
  authController.resetPassword
);
router.post("/logout", requireAuth, authController.logout);

export default router;
