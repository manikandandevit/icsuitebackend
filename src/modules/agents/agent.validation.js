import { z } from "zod";
import { isTimeZone } from "../../utils/schedule.js";

const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id");

const customCapabilities = z
  .array(
    z.object({
      key: z.string().regex(/^custom_[a-z0-9]{1,40}$/, "Invalid skill key"),
      name: z.string().trim().min(2, "Skill name must be at least 2 characters").max(60, "Skill name must be at most 60 characters"),
      rule: z.string().trim().min(1, "Skill purpose is required").max(2000, "Skill purpose must be at most 2000 characters"),
      description: z.string().trim().max(200, "Skill description must be at most 200 characters").optional().default(""),
    })
  )
  .max(20, "An agent can have at most 20 custom skills")
  .refine((list) => new Set(list.map((c) => c.key)).size === list.length, "Two skills have the same key")
  .refine((list) => new Set(list.map((c) => c.name.toLowerCase())).size === list.length, "Two skills have the same name");

export const createAgentSchema = z.object({
  name: z.string().trim().min(2, "Agent name must be at least 2 characters").max(80, "Agent name must be at most 80 characters"),
  platform: z.enum(["vanden", "isafety", "agriculture"]).optional().default("agriculture"),
  description: z.string().trim().max(300, "Description must be at most 300 characters").optional().default(""),
  instructions: z.string().trim().min(1, "Instructions are required").max(5000, "Instructions must be at most 5000 characters"),
  purpose: z.string().trim().max(4000, "Purpose must be at most 4000 characters").optional().default(""),
  control: z.string().trim().max(4000, "Control must be at most 4000 characters").optional().default(""),
  connectors: z.array(z.string().trim().min(1)).max(20).optional().default([]),
  driveFileIds: z.array(z.string().trim().min(1)).max(200).optional().default([]),
  folderIds: z.array(objectId).max(100).optional().default([]),
  documentIds: z.array(objectId).max(200).optional().default([]),
  customApiIds: z.array(objectId).max(100).optional().default([]),
  allowedUserIds: z.array(objectId).max(500).optional().default([]),
  capabilities: z.array(z.string().trim().min(1)).max(30).optional().default([]),
  customCapabilities: customCapabilities.optional().default([]),
  executionMode: z.enum(["on_demand", "autonomous", "hybrid"]).optional().default("hybrid"),
  requireHumanApproval: z.boolean().optional().default(true),
  riskTierId: z.string({ error: "Select a risk tier" }).regex(/^[a-f\d]{24}$/i, "Select a risk tier"),
  schedule: z
    .object({
      every: z.enum(["off", "hourly", "daily", "weekly"]),
      time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Time must be like 09:00"),
      weekday: z.number().int().min(0).max(6),
      timeZone: z.string().max(60).refine(isTimeZone, "Unknown time zone"),
    })
    .optional(),
  aiConfig: z
    .object({
      provider: z.enum(["", "groq", "openrouter", "openai"]).optional().default(""),
      apiKey: z.string().trim().max(500).optional().default(""),
      model: z.string().trim().max(150).optional().default(""),
    })
    .optional(),
  isActive: z.boolean().optional(),
});

// The stage the person saw, so a late or double click cannot decide the next stage too
export const decideAgentSchema = z.object({
  stage: z.number().int().min(1).max(30),
  reason: z.string().trim().min(1, "Enter a reason").max(500, "Reason must be at most 500 characters"),
});

// Only the fields that were sent. Without this the defaults above would empty every field that was left out.
export const updateAgentSchema = z.looseObject({}).transform((body, ctx) => {
  const result = createAgentSchema.partial().safeParse(body);
  if (!result.success) {
    ctx.issues.push(...result.error.issues);
    return z.NEVER;
  }
  return Object.fromEntries(Object.entries(result.data).filter(([key]) => key in body));
});

export const renameChatSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(80, "Title must be at most 80 characters"),
});

export const sendMessageSchema = z.object({
  text: z.string().trim().min(1, "Message is required").max(4000, "Message must be at most 4000 characters"),
});

export const resolveApprovalSchema = z.object({
  decision: z.enum(["approve", "reject"]),
});

const downloadTitle = z.string().trim().min(1).max(300);

export const recordDownloadSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("document"), chatId: objectId, messageId: objectId }),
  z.object({
    kind: z.literal("attachment"),
    agentId: objectId,
    actionId: objectId,
    fileName: z.string().trim().min(1).max(200),
    title: downloadTitle,
  }),
  z.object({ kind: z.literal("file"), documentId: objectId, title: downloadTitle }),
]);

export const createAutomationRuleSchema = z.object({
  name: z.string().trim().min(2, "Rule name is required").max(120),
  condition: z.string().trim().min(2, "Condition is required").max(400),
  action: z.string().trim().min(2, "Action is required").max(400),
  assignedTo: objectId.nullable().optional().default(null),
});

export const createActionSchema = z.object({
  title: z.string().trim().min(2, "Task title is required").max(200, "Task title must be at most 200 characters"),
  description: z.string().trim().max(4000, "Description must be at most 4000 characters").optional().default(""),
  assignedTo: objectId,
  chatId: objectId.nullable().optional().default(null),
  dueAt: z.coerce
    .date()
    .refine((d) => d > new Date(), "The due date must be in the future")
    .nullable()
    .optional()
    .default(null),
});

export const completeActionSchema = z.object({
  reviewText: z.string().trim().min(1, "Review note is required").max(4000, "Review must be at most 4000 characters"),
  attachments: z
    .array(
      z.object({
        fileName: z.string().trim().min(1).max(200),
        mimeType: z.string().trim().min(1).max(120),
        dataBase64: z.string().min(1),
      })
    )
    .max(5, "Maximum 5 attachments allowed")
    .optional()
    .default([]),
});
