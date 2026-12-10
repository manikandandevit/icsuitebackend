import { z } from "zod";

export const updateProfileSchema = z.object({
  userName: z
    .string()
    .trim()
    .toLowerCase()
    .min(3, "UserName must be at least 3 characters")
    .max(30, "UserName must be at most 30 characters")
    .regex(/^[a-z0-9_.]+$/, "UserName can only contain letters, numbers, underscores, and dots"),
  mobileNumber: z
    .string()
    .trim()
    .regex(/^[0-9+\-\s]{7,20}$/, "Invalid mobile number")
    .optional()
    .or(z.literal("")),
  profileImage: z
    .string()
    .trim()
    .refine(
      (val) =>
        val === "" ||
        val.startsWith("https://") ||
        val.startsWith("http://") ||
        val.startsWith("data:image/"),
      "Invalid profile image"
    )
    .optional(),
});
