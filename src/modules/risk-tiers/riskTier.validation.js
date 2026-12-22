import { z } from "zod";
import { RISK_LEVELS } from "./riskTier.model.js";

const fields = {
  level: z.string().trim().min(1, "Level is required").max(30, "Level must be at most 30 characters"),
  risk: z.enum(RISK_LEVELS, { error: "Select a risk" }),
  description: z.string().trim().max(1000, "Description must be at most 1000 characters"),
  isActive: z.boolean(),
};

export const createRiskTierSchema = z.object({
  ...fields,
  description: fields.description.optional().default(""),
  isActive: fields.isActive.optional().default(true),
});

// No defaults here, so only the fields that were sent change
export const updateRiskTierSchema = z
  .object(fields)
  .partial()
  .refine((body) => Object.keys(body).length > 0, "Nothing to change");
