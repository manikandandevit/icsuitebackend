import { z } from "zod";

const fields = {
  name: z.string().trim().min(1, "Stage name is required").max(40, "Stage name must be at most 40 characters"),
  order: z.number().int("Order must be a whole number").min(1, "Order must be 1 or more").max(999, "Order must be 999 or less"),
  description: z.string().trim().max(1000, "Description must be at most 1000 characters"),
  isActive: z.boolean(),
};

export const createStageSchema = z.object({
  ...fields,
  // Left out: the new stage goes after the others
  order: fields.order.optional(),
  description: fields.description.optional().default(""),
  isActive: fields.isActive.optional().default(true),
});

// No defaults here, so only the fields that were sent change
export const updateStageSchema = z
  .object(fields)
  .partial()
  .refine((body) => Object.keys(body).length > 0, "Nothing to change");
