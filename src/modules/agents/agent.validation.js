import { z } from "zod";

const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id");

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
  executionMode: z.enum(["on_demand", "autonomous", "hybrid"]).optional().default("hybrid"),
  requireHumanApproval: z.boolean().optional().default(true),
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
export const decideAgentSchema = z.object({ stage: z.number().int().min(1).max(10) });

export const updateAgentSchema = createAgentSchema.partial();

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
