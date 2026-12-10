import { z } from "zod";

export const registerSchema = z.object({
  email: z.string().trim().toLowerCase().email("Invalid email"),
  userName: z
    .string()
    .trim()
    .toLowerCase()
    .min(3, "UserName must be at least 3 characters")
    .max(30, "UserName must be at most 30 characters")
    .regex(/^[a-z0-9_.]+$/, "UserName can only contain letters, numbers, underscores, and dots"),
  password: z.string().min(6, "Password must be at least 6 characters"),
  profileImage: z.string().trim().url("Invalid profile image URL").optional().or(z.literal("")),
});

export const loginSchema = z.object({
  identifier: z.string().trim().min(1, "Email or UserName is required"),
  password: z.string().min(1, "Password is required"),
});

export const verify2faLoginSchema = z.object({
  twoFactorToken: z.string().min(1, "Two-factor token is required"),
  code: z.string().trim().regex(/^\d{6}$/, "Code must be 6 digits"),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email("Invalid email"),
});

export const resetPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email("Invalid email"),
  otp: z.string().trim().regex(/^\d{6}$/, "OTP must be 6 digits"),
  newPassword: z.string().min(8, "New password must be at least 8 characters"),
});
