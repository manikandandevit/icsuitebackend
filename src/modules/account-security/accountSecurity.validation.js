import { z } from "zod";

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required"),
  newPassword: z.string().min(8, "New password must be at least 8 characters"),
});

export const enable2faSchema = z.object({
  secret: z.string().trim().min(16, "Invalid 2FA secret"),
});
