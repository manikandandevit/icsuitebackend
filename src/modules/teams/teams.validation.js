import { z } from "zod";

export const createTeamUserSchema = z.object({
  email: z.string().trim().toLowerCase().email("Invalid email address"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  role: z.string().trim().min(1, "Role is required"),
});

export const updateTeamUserSchema = z.object({
  email: z.string().trim().toLowerCase().email("Invalid email address").optional(),
  password: z.string().min(8, "Password must be at least 8 characters").optional().or(z.literal("")),
  role: z.string().trim().min(1, "Role is required").optional(),
  isActive: z.boolean().optional(),
});
